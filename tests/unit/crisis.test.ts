import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { asc } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import { nextStatus } from "@/lib/crisis/lifecycle";
import { Disclosure } from "@/lib/crisis/types";
import { ruleFor } from "@/lib/crisis/visibility";
import { commitChangeset, createChangeset, discardChangeset, putChange } from "@/server/crisis/changes";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { activate, channelRefusal, channelsOf, control, liveInstance } from "@/server/crisis/instance";
import { duplicateScenario, itemsOf, putScenarioItem, scenarioOf } from "@/server/crisis/scenarios";
import { boardView, cabinetView, projectorView, worldFor } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { executeDisplay } from "@/server/display";
import { executePortal } from "@/server/portal/controls";
import { execute, getSnapshot } from "@/server/proceedings";

const actor = { id: 1, name: "Demo Chair" };
const T = Date.UTC(2026, 11, 26, 9);
const SIM = Date.UTC(2040, 0, 1);

let db: Db;
let scenario: string;
let first: number, second: number, third: number;

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  scenario = createDevScenario(db);
  [first, second, third] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all().map((d) => d.id) as [number, number, number];
});

const live = (mode: "live" | "rehearsal" = "live") => activate(db, actor, { scenarioId: scenario, mode, simulationStart: SIM }, T);
const row = (id: number) => db.$client.prepare("SELECT * FROM crisis_instance WHERE id = ?").get(id) as Record<string, number | string>;
const rev = (id: number) => row(id).revision as number;
const openPortal = () => executePortal(db, actor, { type: "control", control: "portal", open: true, expectedRevision: 0 });
const openChannel = (id: number, channel: "delegate_access" | "directive", minutes?: number) =>
  control(db, actor, { type: "channel.open", instanceId: id, expectedRevision: rev(id), channel, minutes }, T);
const count = (table: string) => (db.$client.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const titles = (items: { title: string }[]) => items.map((i) => i.title).sort();

describe("migration", () => {
  it("adds the crisis tables to a database in use without disturbing it", () => {
    const folder = mkdtempSync(join(tmpdir(), "sec-migrations-"));
    cpSync(resolve("drizzle"), folder, { recursive: true });
    const journalPath = join(folder, "meta/_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { idx: number }[] };
    writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx <= 10) }));
    const old = openDatabase(":memory:");
    migrate(old, { migrationsFolder: folder });
    seedDemo(old);
    const before = getSnapshot(old, T);
    migrateDatabase(old);
    expect(getSnapshot(old, T)).toEqual(before);
    expect(old.$client.pragma("foreign_key_check")).toEqual([]);
    expect(old.$client.prepare("SELECT count(*) AS n FROM crisis_instance").get()).toEqual({ n: 0 });
    rmSync(folder, { recursive: true });
  });
});

describe("independence from proceedings", () => {
  it("leaves the committee record and its revision alone", () => {
    const before = getSnapshot(db, T);
    const id = live();
    openChannel(id, "directive", 10);
    control(db, actor, { type: "suspend", instanceId: id }, T);
    expect(getSnapshot(db, T)).toEqual(before);
    expect(() => execute(db, actor, before.revision, { type: "session.open" }, T)).not.toThrow();
    expect(liveInstance(db)?.status).toBe("suspended");
  });
});

describe("activation and isolation", () => {
  it("copies the scenario, keeps identifiers and records an unalterable snapshot", () => {
    const id = live();
    const items = itemsOf(db, scenario);
    const board = boardView(db, null, T).instance!;
    expect(board).toMatchObject({ entities: items.length, worldRevision: 1, status: "active" });
    expect(board.channels.every((c) => !c.open)).toBe(true);
    expect(count("crisis_revision")).toBe(items.length);
    const ids = db.$client.prepare("SELECT id FROM crisis_entity ORDER BY id").all();
    expect(ids).toEqual(items.map((i) => ({ id: i.id })));
    expect(() => db.$client.prepare("UPDATE crisis_instance SET initial_snapshot = '{}' WHERE id = ?").run(id)).toThrow(/snapshot/);
    expect(() => db.$client.prepare("DELETE FROM crisis_instance").run()).toThrow(/not deleted/);
  });

  it("does not let an edited or duplicated scenario reach a running crisis", () => {
    const id = live();
    const before = { snapshot: row(id).initial_snapshot, world: worldFor(db, id, { kind: "public" }, T) };
    const item = itemsOf(db, scenario).find((i) => i.kind === "publication")!;
    const data = { ...(JSON.parse(item.data) as object), title: "Rewritten" };
    putScenarioItem(db, actor, scenario, scenarioOf(db, scenario).revision, { id: item.id, kind: "publication", data, disclosure: JSON.parse(item.disclosure) });
    duplicateScenario(db, actor, scenario, "Copy");
    expect(row(id).initial_snapshot).toBe(before.snapshot);
    expect(worldFor(db, id, { kind: "public" }, T)).toEqual(before.world);
  });

  it("keeps instances apart, in queries and in the database", () => {
    const a = live();
    const b = live("rehearsal");
    const set = createChangeset(db, actor, b, { title: "Rehearse", basis: "preparation" });
    putChange(db, actor, b, set, 1, { op: "create", kind: "publication", data: { title: "Rehearsal only", body: "" }, disclosure: [{ audience: "public", level: "full" }] });
    commitChangeset(db, actor, b, set, 2);
    expect(titles(worldFor(db, b, { kind: "public" }, T))).toContain("Rehearsal only");
    expect(titles(worldFor(db, a, { kind: "public" }, T))).not.toContain("Rehearsal only");
    expect(titles(projectorView(db, T).items)).not.toContain("Rehearsal only");
    expect(() => commitChangeset(db, actor, a, set, 2)).toThrow(/does not exist/);
    const inB = (db.$client.prepare("SELECT id FROM crisis_entity WHERE instance_id = ? AND id NOT IN (SELECT id FROM crisis_entity WHERE instance_id = ?)").get(b, a) as { id: string }).id;
    const anyA = (db.$client.prepare("SELECT id FROM crisis_entity WHERE instance_id = ?").get(a) as { id: string }).id;
    expect(() => db.$client.prepare("INSERT INTO crisis_link VALUES (?, ?, ?, 'x')").run(a, anyA, inB)).toThrow(/FOREIGN KEY/);
  });

  it("allows one unfinished live crisis", () => {
    const id = live();
    expect(() => live()).toThrow(/already running/);
    control(db, actor, { type: "conclude", instanceId: id, expectedRevision: rev(id) }, T);
    expect(() => live()).not.toThrow();
  });

  it("refuses a second development scenario on real data", () => {
    db.$client.exec("UPDATE committee SET is_demo = 0");
    expect(() => createDevScenario(db)).toThrow(/demonstration/);
  });
});

describe("drafts and transactions", () => {
  const publication = (title: string) => ({ op: "create" as const, kind: "publication" as const, data: { title, body: "" }, disclosure: [{ audience: "public", level: "full" }] });

  it("shows nothing of a draft until it is committed", () => {
    const id = live();
    const set = createChangeset(db, actor, id, { title: "Draft", basis: "preparation" });
    putChange(db, actor, id, set, 1, publication("Unpublished"));
    expect(titles(projectorView(db, T).items)).not.toContain("Unpublished");
    expect(row(id).world_revision).toBe(1);
    commitChangeset(db, actor, id, set, 2);
    expect(titles(projectorView(db, T).items)).toContain("Unpublished");
    expect(row(id).world_revision).toBe(2);
    expect(() => putChange(db, actor, id, set, 3, publication("Late"))).toThrow(/already been committed/);
    expect(() => db.$client.exec("UPDATE crisis_revision SET data = '{}'")).toThrow(/append-only/);
    expect(() => db.$client.exec("DELETE FROM crisis_change")).toThrow(/not changed/);
  });

  it("publishes all of a draft or none of it", () => {
    const id = live();
    const set = createChangeset(db, actor, id, { title: "Half", basis: "preparation" });
    putChange(db, actor, id, set, 1, publication("Good"));
    putChange(db, actor, id, set, 2, { op: "create", kind: "equipment", data: { name: "x", category: "y", quantity: 1, formationId: "00000000-0000-4000-8000-000000000000" } });
    const before = { entities: count("crisis_entity"), revisions: count("crisis_revision"), audit: count("audit_event") };
    expect(() => commitChangeset(db, actor, id, set, 3)).toThrow(/refers to something/);
    expect({ entities: count("crisis_entity"), revisions: count("crisis_revision"), audit: count("audit_event") }).toEqual(before);
    expect(row(id).world_revision).toBe(1);
  });

  it("refuses a stale draft revision and a draft overtaken by another", () => {
    const id = live();
    const target = itemsOf(db, scenario).find((i) => i.kind === "publication")!;
    const change = (title: string) => ({ op: "update" as const, entityId: target.id, kind: "publication" as const, data: { title, body: "" } });
    const one = createChangeset(db, actor, id, { title: "One", basis: "correction", reason: "typo" });
    const two = createChangeset(db, actor, id, { title: "Two", basis: "preparation" });
    putChange(db, actor, id, one, 1, change("First"));
    putChange(db, actor, id, two, 1, change("Second"));
    expect(() => putChange(db, actor, id, two, 1, change("Again"))).toThrow(/changed before/);
    commitChangeset(db, actor, id, one, 2);
    expect(() => commitChangeset(db, actor, id, two, 2)).toThrow(/changed since/);
    discardChangeset(db, actor, id, two, 2);
    // The disclosure the update did not mention is kept.
    expect(titles(projectorView(db, T).items)).toContain("First");
  });

  it("requires what each basis claims, and validates content", () => {
    const id = live();
    expect(() => createChangeset(db, actor, id, { title: "c", basis: "correction" })).toThrow(/reason/);
    expect(() => createChangeset(db, actor, id, { title: "e", basis: "event" })).toThrow(/Name the event/);
    const set = createChangeset(db, actor, id, { title: "bad", basis: "preparation" });
    expect(() => putChange(db, actor, id, set, 1, { op: "create", kind: "equipment", data: { name: "x", category: "y", quantity: -1 } })).toThrow(/quantity/);
    expect(() => putChange(db, actor, id, set, 1, { op: "create", kind: "national_profile", data: { name: "x" } })).toThrow(/belongs to a delegation/);
    expect(() => putChange(db, actor, id, set, 1, { op: "create", kind: "publication", data: { title: "x", body: "" }, disclosure: [{ audience: "selected", delegations: [9999], level: "full" }] })).toThrow(/roster/);
  });

  it("retires rather than deletes, and not while something depends on it", () => {
    const id = live();
    const formation = itemsOf(db, scenario).find((i) => i.kind === "formation")!;
    const equipment = itemsOf(db, scenario).find((i) => i.kind === "equipment")!;
    const set = createChangeset(db, actor, id, { title: "Retire", basis: "preparation" });
    putChange(db, actor, id, set, 1, { op: "retire", entityId: formation.id, kind: "formation" });
    expect(() => commitChangeset(db, actor, id, set, 2)).toThrow(/refers to something/);
    putChange(db, actor, id, set, 2, { op: "retire", entityId: equipment.id, kind: "equipment" });
    commitChangeset(db, actor, id, set, 3);
    expect(worldFor(db, id, { kind: "delegation", id: first }, T).map((i) => i.id)).not.toContain(formation.id);
    expect(() => db.$client.exec("DELETE FROM crisis_entity")).toThrow();
  });
});

describe("roster changes", () => {
  it("can still retire what belonged to a removed delegation", () => {
    const id = live();
    const profile = itemsOf(db, scenario).find((i) => i.kind === "national_profile" && i.delegationId === second)!;
    db.$client.prepare("UPDATE delegation SET removed_at = 1 WHERE id = ?").run(second);
    const set = createChangeset(db, actor, id, { title: "Withdrawn", basis: "preparation" });
    putChange(db, actor, id, set, 1, { op: "retire", entityId: profile.id, kind: "national_profile" });
    expect(() => commitChangeset(db, actor, id, set, 2)).not.toThrow();
  });
});

describe("own national records", () => {
  const sees = (id: number, delegationId: number) => titles(worldFor(db, id, { kind: "delegation", id: delegationId }, T));

  it("are seen by their owner alone, until the Board withholds one", () => {
    const id = live();
    expect(sees(id, first)).toContain("Test drone");
    expect(sees(id, second)).not.toContain("Test drone");
    const drone = itemsOf(db, scenario).find((i) => i.kind === "equipment")!;
    const set = createChangeset(db, actor, id, { title: "Hide", basis: "preparation" });
    putChange(db, actor, id, set, 1, { op: "update", entityId: drone.id, kind: "equipment", disclosure: [{ audience: "owner", level: "withheld" }] });
    commitChangeset(db, actor, id, set, 2);
    expect(sees(id, first)).not.toContain("Test drone");
  });

  it("can be withheld yet shown in part, and nothing but national records is automatic", () => {
    const rules = [Disclosure.parse({ audience: "owner", level: "withheld" }), Disclosure.parse({ audience: "selected", delegations: [1], level: "headline", shown: { title: "Something" } })];
    expect(ruleFor(rules, { kind: "delegation", id: 1 }, T, 1)?.level).toBe("headline");
    expect(() => Disclosure.parse({ audience: "public", level: "withheld" })).toThrow();
    expect(() => Disclosure.parse({ audience: "owner", level: "full" })).toThrow();
    const id = live();
    const set = createChangeset(db, actor, id, { title: "About them", basis: "preparation" });
    const data = { title: "About them", source: "s", reportedAt: SIM, confidence: "low", verification: "unverified", body: "" };
    putChange(db, actor, id, set, 1, { op: "create", kind: "intelligence", delegationId: first, data });
    commitChangeset(db, actor, id, set, 2);
    expect(sees(id, first)).not.toContain("About them");
  });
});

describe("disclosure", () => {
  it("gives each viewer only what a rule reaches", () => {
    const rule = (audience: "public" | "all" | "selected" | "all_except", delegations: number[] = []) => Disclosure.parse({ audience, delegations, level: "full" });
    const sees = (r: Disclosure, viewer: number | null) => !!ruleFor([r], viewer === null ? { kind: "public" } : { kind: "delegation", id: viewer }, T);
    expect([sees(rule("public"), null), sees(rule("all"), null), sees(rule("all"), 1)]).toEqual([true, false, true]);
    expect([sees(rule("selected", [1]), 1), sees(rule("selected", [1]), 2)]).toEqual([true, false]);
    expect([sees(rule("all_except", [1]), 1), sees(rule("all_except", [1]), 2), sees(rule("all_except", [1]), null)]).toEqual([false, true, false]);
    expect(ruleFor([], { kind: "delegation", id: 1 }, T)).toBeNull();
    expect(() => Disclosure.parse({ audience: "public", level: "redacted" })).toThrow(/only a full disclosure/);
  });

  it("filters on the server, one audience at a time", () => {
    const id = live();
    expect(titles(worldFor(db, id, { kind: "public" }, T))).toEqual(["Test Point", "Test bulletin"]);
    expect(titles(worldFor(db, id, { kind: "delegation", id: first }, T))).toEqual([expect.any(String), "Test Formation", "Test Point", "Test bulletin", "Test drone"].sort());
    expect(titles(worldFor(db, id, { kind: "delegation", id: third }, T))).toEqual(["Test Point", "Test bulletin"]);

    const theirs = worldFor(db, id, { kind: "delegation", id: second }, T);
    const report = theirs.find((i) => i.kind === "intelligence")!;
    expect(report).toEqual({ id: report.id, kind: "intelligence", level: "redacted", title: "A report", text: "[redacted]", geometry: undefined });
    for (const secret of ["Synthetic source", "Synthetic briefing one", "Test Formation", "Test drone", "Test event"]) expect(JSON.stringify(theirs)).not.toContain(secret);
    expect(JSON.stringify(projectorView(db, T))).not.toContain("Synthetic briefing");
  });

  it("strips pointers to what the viewer has not been given", () => {
    const id = live();
    const place = itemsOf(db, scenario).find((i) => i.kind === "geo_feature")!;
    const set = createChangeset(db, actor, id, { title: "Hide the point", basis: "preparation" });
    putChange(db, actor, id, set, 1, { op: "update", entityId: place.id, kind: "geo_feature", disclosure: [] });
    commitChangeset(db, actor, id, set, 2);
    const world = worldFor(db, id, { kind: "delegation", id: first }, T);
    expect(JSON.stringify(world)).not.toContain(place.id);
    expect(world.find((i) => i.kind === "publication")!.data).toMatchObject({ locationIds: [] });
    expect(world.find((i) => i.kind === "formation")!.data).not.toHaveProperty("locationId");
  });

  it("holds a delayed disclosure until its time", () => {
    const id = live();
    const set = createChangeset(db, actor, id, { title: "Later", basis: "preparation" });
    putChange(db, actor, id, set, 1, { op: "create", kind: "publication", data: { title: "Embargoed", body: "" }, disclosure: [{ audience: "public", level: "full", releaseAt: T + 1000 }] });
    commitChangeset(db, actor, id, set, 2);
    expect(titles(projectorView(db, T).items)).not.toContain("Embargoed");
    expect(titles(projectorView(db, T + 1000).items)).toContain("Embargoed");
  });

  it("covers the Situation Room with the wall's emergency blank", () => {
    live();
    executeDisplay(db, actor, { type: "blank" }, T);
    expect(projectorView(db, T)).toMatchObject({ blank: true, title: "", items: [] });
  });

  it("sends a delegation nothing until the Board opens crisis access", () => {
    const id = live();
    expect(cabinetView(db, first, T)).toMatchObject({ available: false, items: [] });
    openPortal();
    expect(cabinetView(db, first, T).available).toBe(false);
    // Crisis access is its own switch: it works with the portal open or closed.
    executePortal(db, actor, { type: "control", control: "portal", open: false, expectedRevision: 1 });
    openChannel(id, "delegate_access");
    expect(cabinetView(db, first, T)).toMatchObject({ available: true, status: "active" });
    control(db, actor, { type: "conclude", instanceId: id, expectedRevision: rev(id) }, T);
    expect(cabinetView(db, first, T)).toMatchObject({ available: false, status: "concluded", items: [] });
  });
});

describe("lifecycle, channels and clocks", () => {
  it("moves only along the permitted states", () => {
    expect([nextStatus("active", "suspend"), nextStatus("suspended", "resume"), nextStatus("suspended", "conclude")]).toEqual(["suspended", "active", "concluded"]);
    expect([nextStatus("active", "resume"), nextStatus("concluded", "resume")]).toEqual([null, null]);
  });

  it("gates each channel on its own", () => {
    expect(channelRefusal(db, "directive", T)).toMatch(/No crisis/);
    const id = live();
    openChannel(id, "directive", 10);
    expect(channelRefusal(db, "directive", T)).toMatch(/delegate access/);
    openChannel(id, "delegate_access");
    expect(channelRefusal(db, "directive", T)).toBeNull();
    expect(channelRefusal(db, "communique", T)).toMatch(/closed/);
    expect(channelRefusal(db, "directive", T + 10 * 60_000)).toMatch(/deadline has passed/);
    // Closing is never refused as stale.
    control(db, actor, { type: "channel.close", instanceId: id, channel: "directive" }, T);
    expect(channelRefusal(db, "directive", T)).toMatch(/closed/);
  });

  it("freezes deadlines and the simulation clock while suspended", () => {
    const id = live();
    openChannel(id, "delegate_access");
    openChannel(id, "directive", 10);
    control(db, actor, { type: "clock.set", instanceId: id, expectedRevision: rev(id), time: SIM, rate: 60 }, T);
    control(db, actor, { type: "clock.start", instanceId: id, expectedRevision: rev(id) }, T);
    control(db, actor, { type: "suspend", instanceId: id }, T + 60_000);
    const held = () => channelsOf(db, id).find((c) => c.channel === "directive")!;
    expect(held()).toMatchObject({ deadline: null, remaining: 9 * 60_000 });
    expect(boardView(db, null, T + 3_600_000).instance!.simulation).toMatchObject({ time: SIM + 60 * 60_000, running: false });
    expect(channelRefusal(db, "directive", T + 3_600_000)).toMatch(/suspended/);
    control(db, actor, { type: "resume", instanceId: id, expectedRevision: rev(id) }, T + 3_600_000);
    expect(held()).toMatchObject({ deadline: T + 3_600_000 + 9 * 60_000, remaining: null });
    expect(boardView(db, null, T + 3_600_000).instance!.simulation).toMatchObject({ time: SIM + 60 * 60_000, running: true });
  });

  it("refuses stale commands and anything after conclusion", () => {
    const id = live();
    expect(() => control(db, actor, { type: "conclude", instanceId: id, expectedRevision: 0 }, T)).toThrow(/changed before/);
    control(db, actor, { type: "conclude", instanceId: id, expectedRevision: rev(id) }, T);
    expect(() => control(db, actor, { type: "suspend", instanceId: id }, T)).toThrow(/concluded/);
    expect(() => createChangeset(db, actor, id, { title: "x", basis: "preparation" })).toThrow(/concluded/);
    expect(() => db.$client.prepare("UPDATE crisis_instance SET status = 'active' WHERE id = ?").run(id)).toThrow(/concluded/);
    expect(() => db.$client.exec("UPDATE crisis_entity SET data = '{}'")).toThrow(/concluded/);
  });

  it("records who did what", () => {
    const id = live();
    openChannel(id, "directive", 5);
    control(db, actor, { type: "suspend", instanceId: id }, T);
    const actions = (db.$client.prepare("SELECT action, actor_label FROM audit_event WHERE action LIKE 'crisis.%'").all() as { action: string; actor_label: string }[]).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["crisis.scenario_created", "crisis.activated", "crisis.world_changed", "crisis.channel_open", "crisis.suspend"]));
  });
});

describe("crisis documents", () => {
  it("keeps authorship, sealed versions and signatures", () => {
    const id = live();
    const sql = db.$client;
    sql.prepare("INSERT INTO crisis_document (instance_id, id, type, delegation_id, created_at) VALUES (?, 'd', 'directive', ?, 0)").run(id, first);
    sql.prepare("INSERT INTO crisis_document_version (instance_id, document_id, number, title, body, saved_at) VALUES (?, 'd', 1, 't', 'b', 0)").run(id);
    const sign = () => sql.prepare("INSERT INTO crisis_signature (instance_id, document_id, version, delegation_id, consented_at) VALUES (?, 'd', 1, ?, 0)").run(id, second);
    expect(sign).toThrow(/sealed/);
    sql.exec("UPDATE crisis_document_version SET sealed = 1");
    sign();
    expect(() => sql.exec("UPDATE crisis_document_version SET body = 'x'")).toThrow(/sealed/);
    expect(() => sql.exec("UPDATE crisis_document SET delegation_id = 2")).toThrow(/author/);
    expect(() => sql.exec("DELETE FROM crisis_signature")).toThrow(/not removed/);
  });
});
