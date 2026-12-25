import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Narrative, ScenarioPackage } from "@/lib/crisis/scenario";
import { resolveSession } from "@/server/auth/sessions";
import { isPublicRequestAllowed } from "@/server/ingress";
import { boardAttachment } from "@/server/crisis/attachments";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { delegateCommand, delegateDesk } from "@/server/crisis/documents";
import { activate, channelRefusal, control, liveInstance } from "@/server/crisis/instance";
import { closeRehearsal, openRehearsal, rehearsals, resetRehearsal, testAccess } from "@/server/crisis/rehearsal";
import { runSchedule } from "@/server/crisis/scheduler";
import { addAsset, assetsOf, removeAsset } from "@/server/crisis/scenario-assets";
import { scenarioDesk } from "@/server/crisis/scenario-desk";
import { exportScenario, importScenario } from "@/server/crisis/scenario-package";
import { previewScenario, validateScenario } from "@/server/crisis/scenario-validate";
import { createScenario, duplicateScenario, importNational, itemsOf, putScenarioItem, removeScenarioItem, scenarioOf, updateScenario } from "@/server/crisis/scenarios";
import { boardWorld, cabinetView, worldFor } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { crisisInstance, crisisScenario } from "@/server/db/crisis-schema";
import { delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import national from "../../docs/examples/synthetic-maritime.json";

/* Everything here is invented test content. */

const actor = { id: 1, name: "Demo Chair" };
const T = Date.UTC(2026, 11, 26, 9);
const SIM = Date.UTC(2040, 0, 1);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

let folder: string;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "sec-scenarios-"));
  process.env.DOCUMENTS_PATH = folder;
});
afterAll(() => {
  delete process.env.DOCUMENTS_PATH;
  rmSync(folder, { recursive: true, force: true });
});

let db: Db;
let scenario: string;
let first: number, second: number;

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  scenario = createDevScenario(db);
  [first, second] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all().map((d) => d.id) as [number, number];
});

const rev = (id = scenario) => scenarioOf(db, id).revision;
const put = (item: Parameters<typeof putScenarioItem>[4], id = scenario) => putScenarioItem(db, actor, id, rev(id), item);
const count = (table: string) => (db.$client.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const messages = (id = scenario) => validateScenario(db, id, T).errors.map((e) => e.message).join("\n");
const bulletin = (title: string, extra: object = {}) => ({ kind: "publication" as const, data: { title, body: "Invented text.", ...extra }, disclosure: [{ audience: "public", level: "full" }] });
const timedEvent = (releaseIds: string[], at = SIM + 3_600_000) => ({ kind: "event" as const, data: { title: "Timed release", trigger: { type: "simulation_time", at }, releaseIds } });
const instance = (id: number) => db.select().from(crisisInstance).where(eq(crisisInstance.id, id)).get()!;

describe("library", () => {
  it("creates, edits and duplicates without the copy following the master", () => {
    updateScenario(db, actor, scenario, rev(), { title: "Master", config: { simulationStart: SIM, clockRate: 4, internet: "permitted" } });
    const copy = duplicateScenario(db, actor, scenario, "Copy");
    expect(scenarioOf(db, copy)).toMatchObject({ config: scenarioOf(db, scenario).config });
    put(bulletin("Only in the master"));
    expect(itemsOf(db, copy)).toHaveLength(itemsOf(db, scenario).length - 1);
  });

  it("refuses a stale edit", () => {
    const seen = rev();
    put(bulletin("First"));
    expect(() => updateScenario(db, actor, scenario, seen, { title: "Late" })).toThrow(/changed before/);
  });

  it("has no place for national objectives or endings", () => {
    expect(() => put({ kind: "national_profile", delegationId: first, data: { name: "X", objectives: ["Win"] } })).toThrow();
    expect(Narrative.safeParse({ ending: "The crisis ends" }).success).toBe(false);
    expect(Narrative.safeParse({ threads: [{ title: "T", branches: [{ title: "B", mandatory: true }] }] }).success).toBe(false);
  });

  it("imports a national package into a scenario, all or nothing", () => {
    const empty = createScenario(db, actor, "Empty");
    importNational(db, actor, empty, rev(empty), first, national);
    expect(itemsOf(db, empty).filter((i) => i.kind === "formation").length).toBe(national.formations.length);
    expect(validateScenario(db, empty, T).errors).toEqual([]);
    const before = itemsOf(db, empty).length;
    expect(() => importNational(db, actor, empty, rev(empty), second, { ...national, equipment: [{ name: "X", category: "Y", quantity: 1, allocations: [{ formation: "none", quantity: 1 }] }] })).toThrow(/does not contain/);
    expect(itemsOf(db, empty)).toHaveLength(before);
  });
});

describe("validation", () => {
  it("passes the synthetic scenario and keeps nothing of its trial", () => {
    expect(validateScenario(db, scenario, T).errors).toEqual([]);
    expect(count("crisis_instance")).toBe(0);
    expect(count("crisis_entity")).toBe(0);
    expect(count("crisis_attachment")).toBe(0);
  });

  it("finds missing references", () => {
    put({ kind: "publication", data: { title: "Loose", body: "x", locationIds: [randomUUID()] } });
    expect(messages()).toMatch(/Loose: refers to something/);
  });

  it("finds invalid hierarchies", () => {
    const [a, b] = [randomUUID(), randomUUID()];
    put({ id: a, kind: "formation", delegationId: first, data: { name: "A", echelon: "Brigade" } });
    put({ id: b, kind: "formation", delegationId: first, data: { name: "B", echelon: "Brigade", parentId: a } });
    put({ id: a, kind: "formation", delegationId: first, data: { name: "A", echelon: "Brigade", parentId: b } });
    expect(messages()).toMatch(/beneath itself/);
  });

  it("finds inventory held by another country's formation", () => {
    const unit = randomUUID();
    put({ id: unit, kind: "formation", delegationId: second, data: { name: "Theirs", echelon: "Battalion" } });
    put({ kind: "equipment", delegationId: first, data: { name: "Stock", category: "c", quantity: 1, allocations: [{ formationId: unit, quantity: 1 }] } });
    expect(messages()).toMatch(/owning delegation/);
  });

  it("finds a second profile for one delegation", () => {
    put({ kind: "national_profile", delegationId: first, data: { name: "Again" } });
    expect(messages()).toMatch(/already has national profile/);
  });

  it("finds unavailable files", () => {
    put({ kind: "intelligence", data: { title: "With file", source: "s", reportedAt: SIM, confidence: "low", verification: "unverified", body: "b", attachmentIds: [randomUUID()] } });
    expect(messages()).toMatch(/does not hold/);
  });

  it("finds Board notes and briefings that would be sent out", () => {
    put({ kind: "external_actor", data: { name: "Agency", category: "other", boardNote: "The agency is secretly compromised" } });
    put(bulletin("Leak", { body: "Sources say: the agency is secretly compromised." }));
    put({ kind: "national_profile", delegationId: second, data: { name: "Open book", briefing: "Private." }, disclosure: [{ audience: "public", level: "full" }] });
    const found = validateScenario(db, scenario, T).errors.filter((e) => e.area === "confidentiality");
    const said = found.map((e) => e.message).join("\n");
    expect(said).toMatch(/Leak: would send the Board's private note/);
    expect(said).toMatch(/Open book: .*confidential briefing/);
  });

  it("refuses something visible that points at something an event has yet to publish", () => {
    const held = randomUUID();
    put({ id: held, ...bulletin("Later") });
    put(bulletin("Now", { relatedIds: [held] }));
    put(timedEvent([held]));
    expect(messages()).toMatch(/until an event publishes it/);
  });

  it("blocks live activation but not a rehearsal", () => {
    put(bulletin("Leak", { body: "The secret is that nothing happened" }));
    put({ kind: "external_actor", data: { name: "A", category: "other", boardNote: "The secret is that nothing happened" } });
    expect(() => activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: SIM }, T)).toThrow(/does not pass validation/);
    expect(openRehearsal(db, actor, scenario, SIM, 60, T)).toBeGreaterThan(0);
  });
});

describe("activation", () => {
  it("holds released items back, schedules them unapproved and keeps the master out", () => {
    const held = randomUUID();
    put({ id: held, ...bulletin("Held bulletin") });
    put(timedEvent([held]));
    updateScenario(db, actor, scenario, rev(), { config: { simulationStart: SIM, clockRate: 2, internet: "not_permitted" } });
    const id = activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: SIM }, T);
    expect(instance(id)).toMatchObject({ internet: "not_permitted", simRate: 2, simRunning: false });
    const titles = () => boardWorld(db, id).map((i) => i.title);
    expect(titles()).not.toContain("Held bulletin");
    expect(db.$client.prepare("SELECT status, trigger, approved_hash FROM crisis_schedule").all()).toEqual([{ status: "scheduled", trigger: "simulation_time", approved_hash: null }]);

    const snapshot = instance(id).initialSnapshot;
    put({ id: held, ...bulletin("Rewritten") });
    put(bulletin("Added afterwards"));
    updateScenario(db, actor, scenario, rev(), { title: "Renamed" });
    expect(instance(id).initialSnapshot).toBe(snapshot);
    expect(instance(id).title).not.toBe("Renamed");
    expect(titles()).not.toContain("Added afterwards");
    expect(() => db.$client.prepare("UPDATE crisis_instance SET initial_snapshot = '{}'").run()).toThrow(/snapshot/);
  });

  it("copies scenario files into the instance", () => {
    const file = addAsset(db, actor, scenario, rev(), { name: "map.png", data: PNG }, T);
    put({ kind: "intelligence", data: { title: "Pictured", source: "s", reportedAt: SIM, confidence: "low", verification: "unverified", body: "b", attachmentIds: [file.id] } });
    expect(() => removeAsset(db, actor, scenario, rev(), file.id)).toThrow(/report carries/);
    const id = activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: SIM }, T);
    expect(boardAttachment(db, id, file.id)?.data.equals(PNG)).toBe(true);
  });
});

describe("packages", () => {
  it("round-trips without secrets, using delegation codes", () => {
    const file = addAsset(db, actor, scenario, rev(), { name: "map.png", data: PNG }, T);
    put({ kind: "intelligence", data: { title: "Pictured", source: "s", reportedAt: SIM, confidence: "low", verification: "unverified", body: "b", attachmentIds: [file.id] }, disclosure: [{ audience: "selected", delegations: [first], level: "full" }] });
    db.update(delegation).set({ accessCodeHash: "ACCESS-HASH-MARKER" }).where(eq(delegation.id, first)).run();
    const pack = exportScenario(db, actor, scenario);
    const text = JSON.stringify(pack);
    expect(text).not.toMatch(/ACCESS-HASH-MARKER|password|token|Demo Chair/i);
    expect(ScenarioPackage.safeParse(pack).success).toBe(true);

    const copy = importScenario(db, actor, JSON.parse(text));
    expect(copy).not.toBe(scenario);
    const shape = (id: string) => itemsOf(db, id).map(({ id: itemId, kind, delegationId, data, disclosure }) => ({ itemId, kind, delegationId, data: JSON.parse(data), disclosure: JSON.parse(disclosure) }));
    expect(shape(copy)).toEqual(shape(scenario));
    expect(assetsOf(db, copy).map((a) => a.sha256)).toEqual(assetsOf(db, scenario).map((a) => a.sha256));
    expect(validateScenario(db, copy, T).errors).toEqual([]);
  });

  it("refuses unknown delegations, damaged files and extra fields, keeping nothing", () => {
    addAsset(db, actor, scenario, rev(), { name: "map.png", data: PNG }, T);
    const pack = exportScenario(db, actor, scenario);
    const before = count("crisis_scenario");
    expect(() => importScenario(db, actor, { ...pack, delegations: [{ code: "ZZZ", name: "?" }] })).toThrow(/no delegation with the code ZZZ/);
    expect(() => importScenario(db, actor, { ...pack, assets: [{ ...pack.assets[0]!, base64: "AAAA" }] })).toThrow(/damaged/);
    expect(() => importScenario(db, actor, { ...pack, liveCodes: [] })).toThrow(/can be read/);
    expect(count("crisis_scenario")).toBe(before);
  });
});

describe("rehearsals", () => {
  const run = () => openRehearsal(db, actor, scenario, SIM, 1000, T);
  const openChannel = (id: number, channel: "delegate_access" | "directive") => control(db, actor, { type: "channel.open", instanceId: id, expectedRevision: instance(id).revision, channel }, T);
  const who = (token: string) => resolveSession(db, "rehearsal", token, new Date(T))!;

  it("runs an accelerated clock and sends a due event to review, not to publication", () => {
    const held = randomUUID();
    put({ id: held, ...bulletin("Held bulletin") });
    put(timedEvent([held]));
    const id = run();
    expect(instance(id)).toMatchObject({ mode: "rehearsal", simRunning: true, simRate: 1000 });
    expect(runSchedule(db, T + 5000)).toMatchObject([{ result: "review" }]);
    expect(boardWorld(db, id).map((i) => i.title)).not.toContain("Held bulletin");
  });

  it("gives test access to its own instance only", () => {
    const live = activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: SIM }, T);
    const id = run();
    const token = testAccess(db, actor, id, second, T);
    const tester = who(token);
    expect(tester).toMatchObject({ id: second, rehearsal: id });
    // It is no other sort of sign-in: not a delegate's, so never a ballot or a submission.
    expect(resolveSession(db, "delegate", token, new Date(T))).toBeNull();
    expect(resolveSession(db, "eb", token, new Date(T))).toBeNull();

    openChannel(id, "delegate_access");
    openChannel(id, "directive");
    expect(channelRefusal(db, "directive", T, id)).toBeNull();
    expect(channelRefusal(db, "directive", T)).not.toBeNull();
    expect(cabinetView(db, second, T, id).available).toBe(true);
    expect(cabinetView(db, second, T).available).toBe(false);

    delegateCommand(db, tester, { type: "create", documentType: "directive" }, T);
    expect(db.$client.prepare("SELECT instance_id FROM crisis_document").all()).toEqual([{ instance_id: id }]);
    expect(delegateDesk(db, tester, T).documents).toHaveLength(1);
    expect(delegateDesk(db, { id: second, name: tester.name }, T).documents).toHaveLength(0);
    expect(liveInstance(db)?.id).toBe(live);
  });

  it("resets from the snapshot or from the scenario, and ends old test access", () => {
    const id = run();
    const token = testAccess(db, actor, id, first, T);
    put(bulletin("Written since"));
    const same = resetRehearsal(db, actor, id, "snapshot", T);
    expect(instance(id).status).toBe("concluded");
    expect(who(token)).toBeNull();
    expect(instance(same).snapshotHash).toBe(instance(id).snapshotHash);
    expect(worldFor(db, same, { kind: "public" }, T).map((i) => i.title)).not.toContain("Written since");
    const fresh = resetRehearsal(db, actor, same, "scenario", T);
    expect(worldFor(db, fresh, { kind: "public" }, T).map((i) => i.title)).toContain("Written since");
    expect(rehearsals(db, T).map((r) => r.id)).toEqual([fresh]);
    closeRehearsal(db, actor, fresh, T);
    expect(rehearsals(db, T)).toEqual([]);
  });

  it("leaves every builder route off the public listener", () => {
    for (const path of ["/crisis/scenarios", "/api/eb/crisis/scenarios", "/api/eb/crisis/scenarios/export", "/api/eb/crisis/scenarios/assets"]) {
      expect(isPublicRequestAllowed("GET", path)).toBe(false);
      expect(isPublicRequestAllowed("POST", path)).toBe(false);
    }
  });

  it("never resets, closes or enters the live crisis", () => {
    const live = activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: SIM }, T);
    expect(() => resetRehearsal(db, actor, live, "snapshot", T)).toThrow(/live crisis/);
    expect(() => closeRehearsal(db, actor, live, T)).toThrow(/live crisis/);
    expect(() => testAccess(db, actor, live, first, T)).toThrow(/live crisis/);
  });
});

describe("builder views", () => {
  it("previews the opening world as each audience", () => {
    const report = (viewer: number) => previewScenario(db, scenario, { kind: "delegation", id: viewer }, T).items.filter((i) => i.kind === "intelligence");
    expect(report(second)).toMatchObject([{ level: "redacted", title: "A report" }]);
    expect(report(first)).toEqual([]);
    expect(scenarioDesk(db, { id: scenario, as: "nonsense" }, T).selected?.preview).toBeNull();
    expect(db.select().from(crisisScenario).all()).toHaveLength(1);
  });

  it("drops an item on removal", () => {
    const id = put(bulletin("Gone"));
    removeScenarioItem(db, actor, scenario, rev(), id);
    expect(itemsOf(db, scenario).some((i) => i.id === id)).toBe(false);
  });
});
