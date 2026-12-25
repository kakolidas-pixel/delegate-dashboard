import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { dataFrom, fromLines, openForm } from "@/components/crisis/registry/form";
import { adjust, debtRatio, formatIndicator, INDICATORS } from "@/lib/crisis/indicators";
import { DATA, type Kind } from "@/lib/crisis/types";
import type { Item } from "@/lib/crisis/views";
import { documentsAt } from "@/lib/geo/documents";
import { overlayFeatures } from "@/lib/geo/overlays";
import { commitChangeset, createChangeset, discardChangeset, putChange } from "@/server/crisis/changes";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { editorPage } from "@/server/crisis/editor";
import { activate, control } from "@/server/crisis/instance";
import { registryEdit, type RegistryCommand } from "@/server/crisis/registry";
import { boardWorld, cabinetView, projectorView, worldFor } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";

const actor = { id: 1, name: "Demo Chair" };
const indicator = (key: string) => INDICATORS.find((i) => i.key === key)!;
const open = { audience: "public", level: "full", delegations: [] };

describe("indicator definitions", () => {
  it("defines each indicator once", () => {
    expect(new Set(INDICATORS.map((i) => i.key)).size).toBe(INDICATORS.length);
    const fields = [...Object.keys(DATA.economy.shape), ...Object.keys(DATA.domestic.shape)];
    for (const i of INDICATORS) expect(fields.filter((f) => f === i.key)).toHaveLength(1);
  });

  it("adjusts, rounds and refuses what falls outside", () => {
    expect(adjust(indicator("gdp"), 1000, "scale", -2.55)).toEqual({ value: 975 });
    expect(adjust(indicator("inflation"), 3, "add", 1.25)).toEqual({ value: 4.3 });
    expect(adjust(indicator("foodSecurity"), undefined, "set", 70)).toEqual({ value: 70 });
    expect(adjust(indicator("foodSecurity"), undefined, "add", 5)).toHaveProperty("problem");
    expect(adjust(indicator("foodSecurity"), 98, "add", 5)).toHaveProperty("problem");
    expect(adjust(indicator("debt"), 5, "set", Number.NaN)).toHaveProperty("problem");
  });

  it("writes money in US dollars and derives the debt ratio", () => {
    expect(formatIndicator(1_250_000_000_000, "usd")).toBe("$1.25T");
    expect(formatIndicator(undefined, "usd")).toBe("Not stated");
    expect(debtRatio({ debt: 50, gdp: 200 })).toBe(25);
    expect(debtRatio({ debt: 50 })).toBeNull();
  });

  it("keeps figures out of the national profile", () => {
    expect(DATA.national_profile.safeParse({ name: "X", indicators: {} }).success).toBe(true);
    expect(DATA.national_profile.safeParse({ name: "X", indicators: { gdp: 1 } }).success).toBe(false);
  });

  it("reads leadership from institution lines, old lines unchanged", () => {
    expect(fromLines("institutions", "Assembly | Legislature | Speaker")).toEqual([{ name: "Assembly", role: "Legislature", holder: "Speaker" }]);
    expect(fromLines("institutions", "President | Head of state | A. Person | Functioning | B. Deputy | Yes")).toEqual([
      { name: "President", role: "Head of state", holder: "A. Person", status: "functioning", successor: "B. Deputy", leader: "yes" },
    ]);
    const form = openForm("national_profile");
    const result = dataFrom({ ...form, values: { name: "X", institutions: "President | | | | | yes" } });
    expect("data" in result && DATA.national_profile.safeParse(result.data).success).toBe(true);
  });
});

describe("economy and domestic records", () => {
  let db: Db;
  let instanceId: number;
  let a: number, b: number;

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    seedDemo(db);
    const scenario = createDevScenario(db);
    [, , a, b] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all().map((d) => d.id) as [number, number, number, number];
    instanceId = activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: 0 });
    control(db, actor, { type: "channel.open", instanceId, expectedRevision: 1, channel: "delegate_access" });
  });

  type Put = { kind: Kind; data?: unknown; disclosure?: unknown; delegationId?: number | null; entityId?: string; op?: "create" | "update" | "retire" };
  function publish(...changes: Put[]) {
    const draft = createChangeset(db, actor, instanceId, { title: "Test", basis: "preparation" });
    const ids = changes.map((change, i) => putChange(db, actor, instanceId, draft, i + 1, { op: "create", ...change }));
    commitChangeset(db, actor, instanceId, draft, changes.length + 1);
    return ids;
  }
  type Adjust = Partial<Extract<RegistryCommand, { type: "indicators.adjust" }>>;
  const bulk = (draftId: string, expectedRevision: number, extra: Adjust) =>
    registryEdit(db, actor, { type: "indicators.adjust", instanceId, draftId, expectedRevision, indicator: "gdp", op: "set", amount: 1000, delegationIds: [a, b], advisory: "", ...extra });
  const draft = () => createChangeset(db, actor, instanceId, { title: "Bulk", basis: "preparation" });
  const revisionOf = (draftId: string) => editorPage(db, { draft: draftId }).drafts.find((d) => d.id === draftId)!.revision;
  const economies = () => boardWorld(db, instanceId).filter((i) => i.kind === "economy");
  const own = (id: number, kind: Kind): Item | undefined => worldFor(db, instanceId, { kind: "delegation", id }).find((i) => i.kind === kind && i.own);

  it("changes nothing live until the draft is published", () => {
    const id = draft();
    bulk(id, 1, { advisory: "Opening position." });
    expect(economies()).toHaveLength(0);
    expect(own(a, "economy")).toBeUndefined();
    commitChangeset(db, actor, instanceId, id, revisionOf(id));
    expect(economies().map((e) => e.data!.gdp)).toEqual([1000, 1000]);
    expect(own(a, "economy")!.data).toMatchObject({ gdp: 1000, advisory: "Opening position." });
    expect(own(a, "economy")!.data!.inflation).toBeUndefined();
  });

  it("adjusts for all selected or for none", () => {
    const first = draft();
    bulk(first, 1, { delegationIds: [a] });
    commitChangeset(db, actor, instanceId, first, revisionOf(first));
    const second = draft();
    expect(() => bulk(second, 1, { op: "add", amount: 5 })).toThrow(/Set it first/);
    expect(revisionOf(second)).toBe(1);
    discardChangeset(db, actor, instanceId, second, 1);
    expect(economies()).toHaveLength(1);
  });

  it("keeps the other figures, and one record to a delegation", () => {
    const id = draft();
    bulk(id, 1, {});
    bulk(id, revisionOf(id), { indicator: "debt", amount: 400 });
    commitChangeset(db, actor, instanceId, id, revisionOf(id));
    expect(economies()).toHaveLength(2);
    expect(own(a, "economy")!.data).toMatchObject({ gdp: 1000, debt: 400 });
    expect(() => publish({ kind: "economy", delegationId: a, data: { name: "Second" } })).toThrow(/already has an economy record/);
    expect(() => publish({ kind: "economy", data: { name: "Nobody's" } })).toThrow(/belongs to a delegation/);
  });

  it("shows a figure to its owner and to whom it is released, never the Board's note", () => {
    publish({ kind: "economy", delegationId: a, data: { name: "A", gdp: 7, boardNote: "PLANTED" } });
    expect(own(a, "economy")!.data!.gdp).toBe(7);
    expect(worldFor(db, instanceId, { kind: "delegation", id: b }).some((i) => i.kind === "economy")).toBe(false);
    expect(projectorView(db).items.some((i) => i.kind === "economy")).toBe(false);
    expect(JSON.stringify(cabinetView(db, a))).not.toContain("PLANTED");
  });

  it("gives the owner its past figures, leaving out what was withheld at the time", () => {
    const [id] = publish({ kind: "economy", delegationId: a, data: { name: "A", gdp: 1 }, disclosure: [open] });
    const change = (gdp: number, disclosure: unknown) => publish({ op: "update", entityId: id, kind: "economy", delegationId: a, data: { name: "A", gdp, boardNote: "NOTE" }, disclosure });
    change(2, [{ audience: "owner", level: "withheld", delegations: [] }]);
    change(3, [open]);
    const mine = cabinetView(db, a).items.find((i) => i.id === id)!;
    expect(mine.history!.map((h) => h.data.gdp)).toEqual([3, 1]);
    expect(JSON.stringify(mine.history)).not.toContain("NOTE");
    // Another audience given the record gets it as it is now, without its past.
    expect(worldFor(db, instanceId, { kind: "delegation", id: b }).find((i) => i.id === id)!.history).toBeUndefined();
    expect(projectorView(db).items.find((i) => i.id === id)!.history).toBeUndefined();
  });

  it("records services and policies, each once", () => {
    const service = { name: "Water", availability: 60 };
    publish({ kind: "domestic", delegationId: a, data: { name: "A", continuity: "contingency", publicConfidence: 40, services: [service], policies: [{ name: "Curfew", status: "in_force" }] } });
    expect(own(a, "domestic")!.data).toMatchObject({ continuity: "contingency", services: [{ ...service, note: "" }] });
    expect(() => publish({ kind: "domestic", delegationId: b, data: { name: "B", services: [service, service] } })).toThrow(/listed once/);
  });

  it("places a development on the map only for those given the place", () => {
    const [place] = publish({ kind: "geo_feature", data: { name: "Invented Port", geometry: { type: "Point", coordinates: [10, 10] }, level: "local", layer: "humanitarian" }, disclosure: [{ audience: "selected", level: "full", delegations: [a] }] });
    const [event] = publish({ kind: "development", delegationId: a, data: { title: "Invented displacement", category: "humanitarian", locationIds: [place] }, disclosure: [open] });
    const seen = worldFor(db, instanceId, { kind: "delegation", id: a });
    expect(overlayFeatures(seen).find((f) => f.properties.id === event)!.properties.layer).toBe("humanitarian");
    expect(documentsAt(seen, [place!]).map((d) => d.id)).toContain(event);
    const others = worldFor(db, instanceId, { kind: "delegation", id: b });
    expect(others.find((i) => i.id === event)!.data!.locationIds).toEqual([]);
    expect(overlayFeatures(others).some((f) => f.properties.id === event)).toBe(false);
  });
});
