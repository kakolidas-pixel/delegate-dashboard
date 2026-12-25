import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Item } from "@/lib/crisis/views";
import { documentsAt, relatedTo } from "@/lib/geo/documents";
import { animates, effectsOf, phase } from "@/lib/geo/effects";
import { overlayFeatures } from "@/lib/geo/overlays";
import { loadPrefs } from "@/lib/geo/prefs";
import { geometryProblem, shapeOf, wrap } from "@/lib/geo/validate";
import { commitChangeset, createChangeset, putChange } from "@/server/crisis/changes";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { edit, editorPage, history, type EditorCommand } from "@/server/crisis/editor";
import { activate, control } from "@/server/crisis/instance";
import { boardView, cabinetView, projectorView } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { isGeoPath } from "@/server/geo/assets";
import { isPublicRequestAllowed } from "@/server/ingress";

const actor = { id: 1, name: "Demo Chair" };
const T = Date.UTC(2026, 11, 26, 9);
const SQUARE = { type: "Polygon" as const, coordinates: [[[10, 10], [14, 10], [14, 14], [10, 14], [10, 10]] as [number, number][]] };
const POINT = { type: "Point" as const, coordinates: [20, 20] as [number, number] };

let db: Db;
let crisis: number;
let first: number, second: number, third: number;

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  const scenarioId = createDevScenario(db);
  [first, second, third] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all().map((d) => d.id) as [number, number, number];
  crisis = activate(db, actor, { scenarioId, mode: "live", simulationStart: Date.UTC(2040, 0, 1) }, T);
  const revision = (db.$client.prepare("SELECT revision FROM crisis_instance").get() as { revision: number }).revision;
  control(db, actor, { type: "channel.open", instanceId: crisis, expectedRevision: revision, channel: "delegate_access" }, T);
});

const run = (command: object) => edit(db, actor, { instanceId: crisis, ...command } as EditorCommand, T);
const newDraft = () => run({ type: "draft.create", title: "Edits", basis: "preparation" }).draft!;
const draftOf = (id: string) => editorPage(db, { draft: id }, T).drafts.find((d) => d.id === id)!;
const on = (id: string, type: string, extra: object = {}) => run({ type, draftId: id, expectedRevision: draftOf(id).revision, ...extra });
const put = (id: string, change: object) => on(id, "draft.put", { change });
const publish = (id: string) => on(id, "draft.publish");
const feature = (name: string, extra: object = {}) => ({ name, geometry: POINT, level: "local", layer: "military", ...extra });
const count = (table: string) => (db.$client.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

/** Everything each audience other than the Board can be sent, as text. */
const sent = (now = T) => ({
  public: JSON.stringify(projectorView(db, now)),
  first: JSON.stringify(cabinetView(db, first, now)),
  second: JSON.stringify(cabinetView(db, second, now)),
  third: JSON.stringify(cabinetView(db, third, now)),
});
const whoSees = (word: string, now = T) => Object.entries(sent(now)).flatMap(([who, text]) => (text.includes(word) ? [who] : []));

describe("geometry", () => {
  it.each([
    ["a bow tie", [[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]], /crosses/],
    ["an open ring", [[0, 0], [2, 0], [2, 2], [0, 2]], /closed/],
    ["a straight line", [[0, 0], [1, 1], [2, 2], [0, 0]], /straight|crosses/],
    ["a repeated corner", [[0, 0], [2, 0], [2, 0], [2, 2], [0, 0]], /same place/],
    ["a date line crossing", [[170, 0], [-170, 0], [-170, 5], [170, 0]], /date line/],
  ])("refuses %s", (_name, ring, message) => {
    expect(geometryProblem({ type: "Polygon", coordinates: [ring as [number, number][]] })).toMatch(message);
  });

  it("accepts sound shapes, builds them from drawn corners and wraps longitudes", () => {
    expect(geometryProblem(SQUARE)).toBeNull();
    expect(shapeOf("Polygon", [[0, 0], [1, 0]])).toBeNull();
    expect(geometryProblem(shapeOf("Polygon", [[0, 0], [4, 0], [2, 3]])!)).toBeNull();
    expect(wrap([190, 95])).toEqual([-170, 90]);
  });

  it("is enforced by the server, for the object and for a stand-in shape", () => {
    const d = newDraft();
    const bad = { type: "Polygon", coordinates: [[[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]]] };
    expect(() => put(d, { op: "create", kind: "geo_feature", data: feature("x", { geometry: bad }) })).toThrow(/crosses/);
    expect(() => put(d, { op: "create", kind: "geo_feature", data: feature("x"), disclosure: [{ audience: "public", level: "approximate", shown: { title: "y", geometry: bad } }] })).toThrow(/crosses/);
    expect(() => put(d, { op: "create", kind: "effect", data: { name: "x", effect: "strike", geometry: SQUARE } })).toThrow(/Point/);
    expect(() => put(d, { op: "create", kind: "geo_feature", data: feature("x", { form: "control", geometry: SQUARE }) })).toThrow(/holder/);
    expect(draftOf(d).changes).toEqual([]);
  });
});

describe("drafts", () => {
  it("previews through the real filter and keeps nothing", () => {
    const d = newDraft();
    put(d, { op: "create", kind: "geo_feature", data: feature("DraftOnly"), disclosure: [{ audience: "public", level: "full" }] });
    const before = [count("crisis_entity"), count("crisis_revision"), count("audit_event")];
    expect(JSON.stringify(editorPage(db, { draft: d }, T).items)).toContain("DraftOnly");
    expect(JSON.stringify(editorPage(db, { draft: d, as: "public" }, T).items)).toContain("DraftOnly");
    expect(editorPage(db, { draft: d, as: "nonsense" }, T)).toMatchObject({ items: [], objects: [] });
    expect([count("crisis_entity"), count("crisis_revision"), count("audit_event")]).toEqual(before);
    expect(whoSees("DraftOnly")).toEqual([]);
    expect(JSON.stringify(boardView(db, { kind: "public" }, T).instance!.perspective)).not.toContain("DraftOnly");
    publish(d);
    expect(whoSees("DraftOnly")).toEqual(["public", "first", "second", "third"]);
  });

  it("undoes edits one at a time, including a removal", () => {
    const d = newDraft();
    put(d, { op: "create", kind: "geo_feature", data: feature("One") });
    const [{ entityId }] = draftOf(d).changes as unknown as [{ entityId: string }];
    put(d, { op: "create", entityId: "00000000-0000-4000-8000-000000000001", kind: "geo_feature", data: feature("Two") });
    on(d, "draft.remove", { entityId });
    const titles = () => draftOf(d).changes.map((c) => c.title);
    expect(titles()).toEqual(["Two"]);
    on(d, "draft.undo");
    expect(titles()).toEqual(["One", "Two"]);
    on(d, "draft.undo");
    on(d, "draft.undo");
    expect(titles()).toEqual([]);
    expect(() => on(d, "draft.undo")).toThrow(/nothing to undo/);
  });

  it("refuses a stale draft revision and reports a draft that cannot be published", () => {
    const d = newDraft();
    put(d, { op: "create", kind: "geo_feature", data: feature("One") });
    expect(() => run({ type: "draft.publish", draftId: d, expectedRevision: 1 })).toThrow();
    const place = editorPage(db, {}, T).objects.find((o) => o.data.name === "Test Point")!;
    put(d, { op: "retire", entityId: place.id, kind: "geo_feature" });
    expect(editorPage(db, { draft: d }, T).problem).toMatch(/refers to something/);
    expect(() => publish(d)).toThrow(/refers to something/);
  });

  it("keeps every published revision and restores one only through a new draft", () => {
    const d = newDraft();
    const id = "00000000-0000-4000-8000-000000000002";
    const open = [{ audience: "public", level: "full" }];
    put(d, { op: "create", entityId: id, kind: "geo_feature", data: feature("OldName"), disclosure: open });
    publish(d);
    const e = newDraft();
    put(e, { op: "update", entityId: id, kind: "geo_feature", data: feature("NewName") });
    publish(e);
    expect(history(db, crisis, id).map((r) => r.data.name)).toEqual(["NewName", "OldName"]);
    // History is the Board's alone.
    expect(whoSees("OldName")).toEqual([]);
    const f = newDraft();
    on(f, "draft.restore", { entityId: id, revision: 1 });
    expect(whoSees("OldName")).toEqual([]);
    publish(f);
    expect(history(db, crisis, id)).toHaveLength(3);
    expect(whoSees("OldName")).toHaveLength(4);
  });
});

describe("disclosure of new objects", () => {
  const publishOne = (change: object) => {
    const d = newDraft();
    put(d, change);
    publish(d);
  };
  const object = (name: string, disclosure: object[], data: object = {}) => publishOne({ op: "create", kind: "geo_feature", data: feature(name, data), disclosure });

  it("sends each audience only what its rules allow", () => {
    object("BoardSecret", []);
    object("OnlySecond", [{ audience: "selected", delegations: [], level: "full" }].map((r) => ({ ...r, delegations: [second] })));
    object("NotSecond", [{ audience: "all_except", delegations: [second], level: "full" }]);
    object("RealName", [{ audience: "public", level: "approximate", shown: { title: "RoughName", geometry: SQUARE } }], { note: "RealNote" });
    object("LaterName", [{ audience: "public", level: "full", releaseAt: T + 1000 }]);
    expect(whoSees("BoardSecret")).toEqual([]);
    expect(whoSees("OnlySecond")).toEqual(["second"]);
    expect(whoSees("NotSecond")).toEqual(["first", "third"]);
    expect(whoSees("RealName")).toEqual([]);
    expect(whoSees("RealNote")).toEqual([]);
    expect(whoSees("RoughName")).toHaveLength(4);
    expect(whoSees("LaterName")).toEqual([]);
    expect(whoSees("LaterName", T + 1000)).toHaveLength(4);
    // The perspective selector is the same filter.
    for (const [as, who] of [["public", "public"], [String(second), "second"], [String(third), "third"]] as const) {
      const expected = JSON.parse(sent()[who]).items as Item[];
      expect(editorPage(db, { as }, T).items).toEqual(expected);
      expect(editorPage(db, { as }, T).objects).toEqual([]);
    }
  });

  it("does not animate, pin or list anything it was not given in full", () => {
    const strike = { name: "RealStrike", effect: "strike", geometry: POINT };
    publishOne({ op: "create", kind: "effect", data: strike, disclosure: [{ audience: "selected", delegations: [first], level: "full" }, { audience: "public", level: "headline", shown: { title: "Reports of an incident" } }] });
    const full = cabinetView(db, first, T).items;
    const partial = projectorView(db, T).items;
    expect(effectsOf(full).map((e) => e.title)).toContain("RealStrike");
    expect(effectsOf(partial)).toEqual([]);
    expect(overlayFeatures(partial).some((f) => f.properties.title.includes("incident"))).toBe(false);
    expect(sent().public).not.toContain('"strike"');
  });

  it("links several documents to one place, without naming a hidden one", () => {
    const d = newDraft();
    const [place, secret, one, two] = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000001${n}`) as [string, string, string, string];
    const open = [{ audience: "public", level: "full" }];
    const article = (title: string, extra: object) => ({ title, body: `${title} body`, locationIds: [place], ...extra });
    put(d, { op: "create", entityId: place, kind: "geo_feature", data: feature("Harbour"), disclosure: open });
    put(d, { op: "create", entityId: secret, kind: "publication", data: article("SecretMemo", {}) });
    put(d, { op: "create", entityId: two, kind: "publication", data: article("Second story", { datedAt: 2000, relatedIds: [secret] }), disclosure: open });
    put(d, { op: "create", entityId: one, kind: "publication", data: article("First story", { datedAt: 1000, relatedIds: [two] }), disclosure: open });
    publish(d);
    const items = projectorView(db, T).items;
    expect(documentsAt(items, [place]).map((i) => i.title)).toEqual(["First story", "Second story"]);
    const second = items.find((i) => i.id === two)!;
    expect(relatedTo(items, second).map((i) => i.title)).toEqual(["First story"]);
    expect(JSON.stringify(items)).not.toContain(secret);
    expect(whoSees("SecretMemo")).toEqual([]);
  });

  it("drops a retired object and a withdrawn release at once", () => {
    const id = "00000000-0000-4000-8000-000000000020";
    publishOne({ op: "create", entityId: id, kind: "geo_feature", data: feature("Fleeting"), disclosure: [{ audience: "public", level: "full" }] });
    publishOne({ op: "update", entityId: id, kind: "geo_feature", disclosure: [] });
    expect(whoSees("Fleeting")).toEqual([]);
    publishOne({ op: "retire", entityId: id, kind: "geo_feature" });
    expect(editorPage(db, {}, T).objects.map((o) => o.data.name)).not.toContain("Fleeting");
  });

  it("is refused outright on a concluded crisis", () => {
    const set = createChangeset(db, actor, crisis, { title: "Late", basis: "preparation" });
    putChange(db, actor, crisis, set, 1, { op: "create", kind: "geo_feature", data: feature("Late") });
    const revision = (db.$client.prepare("SELECT revision FROM crisis_instance").get() as { revision: number }).revision;
    control(db, actor, { type: "conclude", instanceId: crisis, expectedRevision: revision }, T);
    expect(() => commitChangeset(db, actor, crisis, set, 2)).toThrow(/concluded/);
    expect(() => newDraft()).toThrow(/concluded/);
  });
});

describe("boundaries and presentation", () => {
  it("keeps the editor off the public listener and map routes to map files", () => {
    for (const method of ["GET", "POST"]) expect(isPublicRequestAllowed(method, "/api/eb/crisis/world")).toBe(false);
    expect(isPublicRequestAllowed("GET", "/api/eb/crisis/world?history=x")).toBe(false);
    for (const path of ["/geo/secretariat.db", "/geo/../secretariat.db", "/geo/%2e%2e/secretariat.db", "/maplibre/../../.env"]) {
      expect(isGeoPath(path), path).toBe(false);
      expect(isPublicRequestAllowed("GET", path), path).toBe(false);
    }
  });

  it("stills effects for the low profile and for reduced motion", () => {
    expect([animates("low", false), animates("standard", true), animates("cinematic", false)]).toEqual([false, false, true]);
    expect(phase({ repeat: false }, 100)).toBeNull();
    expect(phase({ repeat: true }, 9)).toBe(0.5);
    const store = { getItem: () => JSON.stringify({ theme: "political", globe: false, quality: "full", hidden: [], camera: null }), setItem: () => {} };
    expect(loadPrefs("board", store)).toMatchObject({ quality: "standard", motion: "system" });
  });
});
