import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DATA, Disclosure, type Kind } from "@/lib/crisis/types";
import type { Item } from "@/lib/crisis/views";
import { MAX_MARKS, marksOf, PER_ASSET, positionAt } from "@/lib/geo/orbits";
import { addAttachment, boardAttachment, delegateAttachment } from "@/server/crisis/attachments";
import { commitChangeset, createChangeset, putChange, revisionsOf } from "@/server/crisis/changes";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { editorPage } from "@/server/crisis/editor";
import { activate, control } from "@/server/crisis/instance";
import { boardWorld, cabinetView, projectorView, worldFor } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { isPublicRequestAllowed } from "@/server/ingress";

const actor = { id: 1, name: "Demo Chair" };
const PDF = new TextEncoder().encode("%PDF-1.7\nsynthetic\n%%EOF");
const rule = (audience: "public" | "all" | "selected", level: "full" | "headline" | "redacted", delegations: number[] = [], shown?: object) => ({ audience, level, delegations, ...(shown && { shown }) });
const report = (extra: object = {}) => ({ title: "Report", source: "SECRET-SOURCE", reportedAt: Date.UTC(2040, 0, 1), confidence: "low", verification: "unverified", body: "Invented.", ...extra });
const satellite = (extra: object = {}) => ({ name: "Test constellation", form: "constellation", total: 40, outOfService: 4, orbit: "LEO", mission: "communications", ...extra });
const system = (extra: object = {}) => ({ name: "Test grid", sector: "energy", availability: 60, integrity: 70, resilience: 40, status: "disrupted", ...extra });

let folder: string;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "secretariat-"));
  process.env.DOCUMENTS_PATH = folder;
});
afterAll(() => {
  delete process.env.DOCUMENTS_PATH;
  rmSync(folder, { recursive: true, force: true });
});

describe("intelligence, space and cyber records", () => {
  let db: Db;
  let instanceId: number;
  let a: number, b: number, c: number;

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    seedDemo(db);
    const scenario = createDevScenario(db);
    [, , a, b, c] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all().map((d) => d.id) as number[] as [number, number, number, number, number];
    instanceId = activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: 0 });
    control(db, actor, { type: "channel.open", instanceId, expectedRevision: 1, channel: "delegate_access" });
  });

  type Put = { kind: Kind; data?: unknown; disclosure?: unknown; delegationId?: number | null; entityId?: string; op?: "create" | "update" | "retire" };
  /** Publishes the changes together, returning their identifiers. */
  function publish(...changes: Put[]) {
    const draft = createChangeset(db, actor, instanceId, { title: "Test", basis: "preparation" });
    const ids = changes.map((change, i) => putChange(db, actor, instanceId, draft, i + 1, { op: "create", ...change }));
    commitChangeset(db, actor, instanceId, draft, changes.length + 1);
    return ids;
  }
  const seenBy = (id: number) => worldFor(db, instanceId, { kind: "delegation", id });
  const find = (items: Item[], id: string) => items.find((i) => i.id === id);

  it("sends nothing without a rule, and never the Board's own fields", () => {
    const [hidden, shared] = publish(
      { kind: "intelligence", data: report({ title: "Board only" }) },
      { kind: "intelligence", data: report({ title: "Shared", misleading: true, boardNote: "PLANTED" }), disclosure: [rule("selected", "full", [a])] },
    );
    const theirs = seenBy(a);
    expect(find(theirs, hidden!)).toBeUndefined();
    expect(find(theirs, shared!)!.data).toMatchObject({ standing: "assessment", source: "SECRET-SOURCE" });
    expect(JSON.stringify(theirs)).not.toMatch(/PLANTED|misleading|boardNote/);
    expect(find(seenBy(b), shared!)).toBeUndefined();
    expect(find(projectorView(db).items, shared!)).toBeUndefined();
    expect(find(boardWorld(db, instanceId), shared!)!.data).toMatchObject({ misleading: true, boardNote: "PLANTED" });
  });

  it("gives each audience its own redacted variant, derived from nothing", () => {
    const [id] = publish({
      kind: "intelligence",
      data: report({ standing: "fact" }),
      disclosure: [
        rule("selected", "redacted", [a], { title: "Variant A", text: "[redacted]", report: { confidence: "high" } }),
        rule("selected", "headline", [b], { title: "Variant B" }),
        rule("public", "headline", [], { title: "Public line" }),
      ],
    });
    expect(find(seenBy(a), id!)).toEqual({ id, kind: "intelligence", level: "redacted", title: "Variant A", text: "[redacted]", geometry: undefined, report: { confidence: "high" } });
    expect(find(seenBy(b), id!)!.title).toBe("Variant B");
    expect(find(seenBy(c), id!)!.title).toBe("Public line");
    expect(JSON.stringify([seenBy(a), seenBy(b), seenBy(c), projectorView(db)])).not.toContain("SECRET-SOURCE");
    expect(Disclosure.safeParse(rule("public", "headline", [], { title: "x", report: { source: "y" } })).success).toBe(false);
  });

  it("links across domains, and hides links to what a viewer was not given", () => {
    const [sat] = publish({ kind: "space_asset", data: satellite(), disclosure: [rule("selected", "full", [a])] });
    const [grid] = publish({ kind: "cyber_system", delegationId: b, data: system({ dependsOnIds: [sat] }) });
    const [older] = publish({ kind: "intelligence", data: report({ aboutIds: [sat, grid] }), disclosure: [rule("all", "full")] });
    const [newer] = publish({ kind: "intelligence", data: report({ contradictsIds: [older], supersedesIds: [older] }), disclosure: [rule("selected", "full", [a])] });

    expect(find(seenBy(a), older!)!.data!.aboutIds).toEqual([sat]);
    expect(find(seenBy(b), older!)!.data!.aboutIds).toEqual([grid]);
    expect(find(seenBy(b), grid!)!.data!.dependsOnIds).toEqual([]);
    expect(find(seenBy(c), older!)!.data!.aboutIds).toEqual([]);
    expect(find(seenBy(a), newer!)!.data!.supersedesIds).toEqual([older]);

    expect(() => publish({ kind: "space_asset", op: "retire", entityId: sat! })).toThrow(/not there/);
    expect(() => publish({ kind: "cyber_system", data: system({ dependsOnIds: [older] }) })).toThrow(/not there/);
    const self = randomUUID();
    expect(() => publish({ kind: "intelligence", entityId: self, data: report({ contradictsIds: [self] }) })).toThrow(/itself/);
  });

  it("gives an owner its records, unless withheld, and tells each only of its own access", () => {
    const [sat] = publish({ kind: "space_asset", delegationId: a, data: satellite({ accessIds: [b] }), disclosure: [rule("all", "full")] });
    const [capability] = publish({ kind: "intel_capability", delegationId: a, data: { name: "Test analysts", discipline: "assessment" } });
    const [grid] = publish({ kind: "cyber_system", delegationId: a, data: system(), disclosure: [{ audience: "owner", level: "withheld" }, rule("selected", "redacted", [a], { title: "Grid", text: "No fault detected." })] });

    expect(find(seenBy(a), capability!)!.own).toBe(true);
    expect(find(seenBy(b), capability!)).toBeUndefined();
    expect(find(seenBy(a), grid!)).toMatchObject({ level: "redacted", text: "No fault detected." });
    expect(find(seenBy(a), sat!)!.data!.access).toBe(false);
    expect(find(seenBy(b), sat!)!.data!.access).toBe(true);
    expect(JSON.stringify([seenBy(a), seenBy(b), projectorView(db)])).not.toContain("accessIds");
    expect(() => publish({ kind: "intel_capability", data: { name: "x", discipline: "assessment" } })).toThrow(/belongs/);
  });

  it("refuses impossible records", () => {
    expect(DATA.space_asset.safeParse(satellite({ form: "satellite" })).success).toBe(false);
    expect(DATA.space_asset.safeParse(satellite({ outOfService: 41 })).success).toBe(false);
    expect(DATA.cyber_system.safeParse(system({ integrity: 101 })).success).toBe(false);
    expect(DATA.intelligence.safeParse(report({ standing: "fact", misleading: true })).success).toBe(false);
    // Reports written before this phase are still read.
    expect(DATA.intelligence.parse(report())).toMatchObject({ standing: "assessment", completeness: "complete", outdated: false, attachmentIds: [] });
  });

  it("keeps every published state, and shows delegations only the latest", () => {
    const [grid] = publish({ kind: "cyber_system", data: system(), disclosure: [rule("all", "full")] });
    publish({ kind: "cyber_system", op: "update", entityId: grid!, data: system({ status: "recovering", availability: 80 }) });
    expect(revisionsOf(db, instanceId, grid!).map((r) => JSON.parse(r.data).status)).toEqual(["recovering", "disrupted"]);
    expect(find(seenBy(a), grid!)!.data!.status).toBe("recovering");
    expect(JSON.stringify(seenBy(a))).not.toContain('"disrupted"');
    publish({ kind: "cyber_system", op: "retire", entityId: grid! });
    expect(find(seenBy(a), grid!)).toBeUndefined();
    expect(revisionsOf(db, instanceId, grid!)).toHaveLength(3);
  });

  it("serves an attachment only while a full record the delegation holds carries it", () => {
    const file = addAttachment(db, actor, instanceId, { name: '../..\\evil"\r\nname.pdf', data: PDF });
    expect(file.name).toBe("evil___name.pdf");
    expect(() => addAttachment(db, actor, instanceId, { name: "page.pdf", data: new TextEncoder().encode("<html>") })).toThrow(/PDF, PNG or JPEG/);
    expect(delegateAttachment(db, a, file.id)).toBeNull();

    const [id] = publish({
      kind: "intelligence",
      data: report({ attachmentIds: [file.id] }),
      disclosure: [rule("selected", "full", [a]), rule("selected", "redacted", [b], { title: "Variant" }), rule("public", "headline", [], { title: "Line" })],
    });
    expect(find(seenBy(a), id!)!.files).toEqual([file]);
    expect(Buffer.from(delegateAttachment(db, a, file.id)!.data)).toEqual(Buffer.from(PDF));
    expect(delegateAttachment(db, b, file.id)).toBeNull();
    expect(JSON.stringify([seenBy(b), projectorView(db)])).not.toContain(file.id);
    expect(boardAttachment(db, instanceId, file.id)).not.toBeNull();

    publish({ kind: "intelligence", op: "update", entityId: id!, disclosure: [] });
    expect(delegateAttachment(db, a, file.id)).toBeNull();
    expect(() => publish({ kind: "intelligence", data: report({ attachmentIds: [randomUUID()] }) })).toThrow(/attachment/);
    expect(() => db.$client.prepare("DELETE FROM crisis_attachment").run()).toThrow(/kept/);
  });

  it("closes attachments with delegate access", () => {
    const file = addAttachment(db, actor, instanceId, { name: "a.pdf", data: PDF });
    publish({ kind: "intelligence", data: report({ attachmentIds: [file.id] }), disclosure: [rule("all", "full")] });
    control(db, actor, { type: "channel.close", instanceId, channel: "delegate_access" });
    expect(cabinetView(db, a).items).toEqual([]);
    expect(delegateAttachment(db, a, file.id)).toBeNull();
  });

  it("exposes only the delegate download on the public listener", () => {
    const path = `/api/delegate/crisis/attachments/${randomUUID()}`;
    expect(isPublicRequestAllowed("GET", path)).toBe(true);
    expect(isPublicRequestAllowed("POST", path)).toBe(false);
    expect(isPublicRequestAllowed("GET", "/api/delegate/crisis/attachments/../../eb")).toBe(false);
    expect(isPublicRequestAllowed("GET", "/api/eb/crisis/attachments")).toBe(false);
  });

  it("previews a draft as an audience through the same filter", () => {
    const draft = createChangeset(db, actor, instanceId, { title: "Preview", basis: "preparation" });
    putChange(db, actor, instanceId, draft, 1, { op: "create", kind: "intelligence", data: report({ boardNote: "PLANTED" }), disclosure: [rule("all", "full")] });
    expect(JSON.stringify(editorPage(db, { draft, as: String(a) }).items)).not.toContain("PLANTED");
    expect(seenBy(a).some((i) => i.kind === "intelligence" && i.data?.boardNote !== undefined)).toBe(false);
  });

  // Generous bounds: these catch a change of order of magnitude, not a slow machine.
  it("filters a large world quickly", () => {
    const many = Array.from({ length: 600 }, (_, i): Put => ({ kind: "cyber_system", data: system({ name: `System ${i}` }), disclosure: [rule("all", "full")] }));
    publish(...many);
    const start = performance.now();
    expect(seenBy(a).filter((i) => i.kind === "cyber_system")).toHaveLength(600);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("orbital schematic", () => {
  const asset = (i: number, data: object = {}): Item => ({ id: `s${i}`, kind: "space_asset", level: "full", title: `S${i}`, data: { orbit: "LEO", total: 1000, outOfService: 500, ...data } });

  it("draws only what it was given an orbit for, within fixed bounds", () => {
    expect(marksOf([{ id: "x", kind: "space_asset", level: "headline", title: "x" }])).toEqual([]);
    const one = marksOf([asset(1)]);
    expect(one).toHaveLength(PER_ASSET);
    expect(one.filter((m) => m.state === "out")).toHaveLength(PER_ASSET / 2);
    expect(marksOf([asset(1, { condition: "destroyed", outOfService: 0 })]).every((m) => m.state === "out")).toBe(true);
    expect(marksOf(Array.from({ length: 200 }, (_, i) => asset(i)))).toHaveLength(MAX_MARKS);
  });

  it("works out a full frame well inside a thirtieth of a second", () => {
    const marks = marksOf(Array.from({ length: 200 }, (_, i) => asset(i, { orbit: ["LEO", "MEO", "GEO", "HEO"][i % 4] })));
    const start = performance.now();
    let sum = 0;
    for (let frame = 0; frame < 300; frame++) for (const mark of marks) sum += positionAt(mark, frame / 30).x;
    expect((performance.now() - start) / 300).toBeLessThan(33);
    expect(Number.isFinite(sum)).toBe(true);
  });
});
