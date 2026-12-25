import { readFileSync } from "node:fs";
import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { hierarchy, referenceCode, registryProblem, unassigned, type RegistryRecord } from "@/lib/crisis/registry";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { commitChangeset, createChangeset } from "@/server/crisis/changes";
import { editorPage } from "@/server/crisis/editor";
import { activate, control } from "@/server/crisis/instance";
import { registryEdit, type RegistryCommand } from "@/server/crisis/registry";
import { cabinetView, projectorView, worldFor } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";

const actor = { id: 1, name: "Demo Chair" };
const pack = (name: string) => JSON.parse(readFileSync(`docs/examples/synthetic-${name}.json`, "utf8")) as Record<string, unknown>;

describe("hierarchy rules", () => {
  const unit = (id: string, echelon: string, parentId?: string, owner = 1): RegistryRecord => ({ id, kind: "formation", delegationId: owner, data: { name: id, echelon, parentId } });

  it("accepts skipped levels, nested commands and reserves", () => {
    expect(registryProblem([unit("a", "Command"), unit("b", "Command", "a"), unit("c", "Brigade", "b"), unit("r", "Reserve", "c"), unit("d", "Battalion", "r")])).toBeNull();
  });
  it("refuses an upside-down hierarchy, even through a reserve", () => {
    expect(registryProblem([unit("a", "Battalion"), unit("b", "Brigade", "a")])).toMatch(/cannot sit under/);
    expect(registryProblem([unit("a", "Battalion"), unit("r", "Reserve", "a"), unit("b", "Division", "r")])).toMatch(/cannot sit under/);
  });
  it("refuses cycles, other countries' parents and same-named siblings", () => {
    expect(registryProblem([unit("a", "Corps", "b"), unit("b", "Corps", "a")])).toMatch(/beneath itself/);
    expect(registryProblem([unit("a", "Corps"), unit("b", "Brigade", "a", 2)])).toMatch(/same delegation/);
    expect(registryProblem([unit("x", "Corps"), { ...unit("y", "Corps"), data: { name: "X", echelon: "corps" } }])).toMatch(/already a formation/);
  });
  it("follows a country's own structure where it names one", () => {
    const profile: RegistryRecord = { id: "p", kind: "national_profile", delegationId: 1, data: { echelons: [{ term: "Legion", type: "regiment", under: ["Host"] }] } };
    expect(registryProblem([profile, unit("h", "Host"), unit("l", "Legion", "h")])).toBeNull();
    expect(registryProblem([profile, unit("c", "Corps"), unit("l", "Legion", "c")])).toMatch(/sits under Host/);
  });
  it("orders parents before children and counts what is unassigned", () => {
    const rows = [
      { id: "b", data: { name: "2", parentId: "a" } },
      { id: "a", data: { name: "HQ" } },
      { id: "c", data: { name: "10", parentId: "a" } },
    ];
    expect(hierarchy(rows).map((r) => [r.record.id, r.depth])).toEqual([["a", 0], ["b", 1], ["c", 1]]);
    expect(unassigned({ quantity: 5, allocations: [{ formationId: "a", quantity: 2 }] })).toBe(3);
    expect(referenceCode("formation", "1a2b3c4d-0000-4000-8000-000000000000")).toBe("FMN-1A2B3C4D");
  });
});

describe("registry commands", () => {
  let db: Db;
  let instanceId: number;
  let draftId: string;
  let third: number, fourth: number, first: number;

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    seedDemo(db);
    const scenario = createDevScenario(db);
    [first, , third, fourth] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all().map((d) => d.id) as [number, number, number, number];
    instanceId = activate(db, actor, { scenarioId: scenario, mode: "live", simulationStart: 0 });
    draftId = createChangeset(db, actor, instanceId, { title: "Registry", basis: "preparation" });
  });

  const draft = () => editorPage(db, { draft: draftId }).drafts.find((d) => d.id === draftId)!;
  type Body = RegistryCommand extends infer C ? (C extends RegistryCommand ? Omit<C, "instanceId" | "draftId" | "expectedRevision"> : never) : never;
  const run = (body: Body) => registryEdit(db, actor, { ...body, instanceId, draftId, expectedRevision: draft().revision } as RegistryCommand);
  const publish = () => commitChangeset(db, actor, instanceId, draftId, draft().revision);
  const objects = (owner?: number) => editorPage(db, { draft: draftId }).objects.filter((o) => owner === undefined || o.delegationId === owner);
  const named = (name: string, owner: number) => objects(owner).find((o) => o.data.name === name)!;
  const importBoth = () => {
    run({ type: "package.import", delegationId: third, package: pack("continental") });
    run({ type: "package.import", delegationId: fourth, package: pack("maritime") });
  };

  it("imports two synthetic countries with different structures, live only once published", () => {
    importBoth();
    const records = () => worldFor(db, instanceId, { kind: "delegation", id: third }).filter((i) => i.own);
    expect(records()).toHaveLength(0);
    publish();
    const theirs = records();
    expect(theirs.map((i) => i.kind).sort()).toEqual(["equipment", "equipment", ...Array(5).fill("formation"), "geo_feature", "national_profile"].sort());
    expect(JSON.stringify(theirs)).not.toContain("Island");
  });

  it("imports all or nothing", () => {
    const broken = pack("continental") as { equipment: { quantity: number }[] };
    broken.equipment[1]!.quantity = 2;
    expect(() => run({ type: "package.import", delegationId: third, package: broken })).toThrow(/allocated/);
    expect(draft().changes).toHaveLength(0);
  });

  it("refuses duplicated allocation and inventory, leaving the draft as it was", () => {
    importBoth();
    const before = draft();
    const carrier = named("Test carrier", third);
    const battalion = named("1st", third);
    const save = (data: Record<string, unknown>) => () => run({ type: "record.save", entityId: carrier.id, kind: "equipment", delegationId: third, data });
    expect(save({ ...carrier.data, allocations: [{ formationId: battalion.id, quantity: 20 }, { formationId: battalion.id, quantity: 20 }] })).toThrow(/once/);
    expect(save({ ...carrier.data, allocations: [{ formationId: named("101", fourth).id, quantity: 1 }] })).toThrow(/own/);
    expect(() => run({ type: "record.save", kind: "equipment", delegationId: third, data: { name: "test CARRIER", category: "vehicle", quantity: 1 } })).toThrow(/already recorded/);
    expect(draft()).toEqual(before);
  });

  it("reorganises within the rules", () => {
    importBoth();
    publish();
    draftId = createChangeset(db, actor, instanceId, { title: "Reorganise", basis: "preparation" });
    const brigade = named("1st Test", third);
    const move = (parentId: string) => () => run({ type: "record.save", entityId: brigade.id, kind: "formation", delegationId: third, data: { ...brigade.data, parentId } });
    expect(move(named("1st", third).id)).toThrow(/beneath itself/);
    move(named("Northern", third).id)();
    publish();
    expect(objects(third).find((o) => o.id === brigade.id)?.data.parentId).toBe(named("Northern", third).id);
  });

  it("retires a formation with everything under it and returns its equipment to stock", () => {
    importBoth();
    publish();
    draftId = createChangeset(db, actor, instanceId, { title: "Stand down", basis: "preparation" });
    run({ type: "record.retire", entityId: named("I", third).id });
    publish();
    const left = objects(third);
    expect(left.filter((o) => o.kind === "formation").map((o) => o.data.name).sort()).toEqual(["Home", "Northern"]);
    expect(left.filter((o) => o.kind === "equipment").map((o) => o.data.allocations)).toEqual([[], []]);
  });

  it("releases installations from formations when retired", () => {
    importBoth();
    run({ type: "record.retire", entityId: named("Test Depot North", third).id });
    expect(named("1st Test", third).data).toMatchObject({ installationIds: [] });
    expect(named("1st Test", third).data.locationId).toBeUndefined();
  });

  it("duplicates structure without minting equipment or carrying places abroad", () => {
    run({ type: "package.import", delegationId: third, package: pack("continental") });
    run({ type: "profile.duplicate", from: third, to: fourth });
    run({ type: "formation.duplicate", entityId: named("Northern", third).id, delegationId: fourth, name: "Southern" });
    const copy = objects(fourth);
    expect(copy.filter((o) => o.kind === "formation")).toHaveLength(5);
    expect(copy.some((o) => o.kind === "equipment" || o.kind === "geo_feature")).toBe(false);
    expect(copy.find((o) => o.data.name === "1st Test")!.data.locationId).toBeUndefined();
    const profile = copy.find((o) => o.kind === "national_profile")!;
    expect(profile.data).toMatchObject({ briefing: "", records: [] });
    expect(() => run({ type: "formation.duplicate", entityId: named("I", third).id, delegationId: third, name: "I" })).toThrow(/already a formation/);
  });

  it("removes assignments to formations a viewer was not given", () => {
    run({ type: "package.import", delegationId: third, package: pack("continental") });
    const drone = named("Test drone", third);
    run({ type: "record.save", entityId: drone.id, kind: "equipment", delegationId: third, data: drone.data, disclosure: [{ audience: "public", delegations: [], level: "full" }] });
    publish();
    const seen = projectorView(db).items.find((i) => i.title === "Test drone")!;
    expect(seen.data!.allocations).toEqual([]);
    expect(seen.own).toBeUndefined();
  });

  it("gives a delegation its records, and nothing of another's", () => {
    importBoth();
    publish();
    control(db, actor, { type: "channel.open", instanceId, expectedRevision: 1, channel: "delegate_access" });
    const view = cabinetView(db, fourth);
    expect(view.items.filter((i) => i.own).map((i) => i.title)).toContain("Fixture Naval Station");
    expect(JSON.stringify(view)).not.toMatch(/Continental|Test Depot|Test carrier/);
    expect(JSON.stringify(cabinetView(db, first))).not.toMatch(/Island|Fixture Naval/);
  });
});
