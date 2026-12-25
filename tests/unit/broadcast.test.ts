/** The Live Situation Room: preview and live, public-only feeds, scenes, sequences, recovery and long running. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Stage } from "@/components/crisis/stage/Stage";
import { BroadcastCommand, Programme, SCENES, stepAt, type SceneKind } from "@/lib/crisis/broadcast";
import { connectFeed, MAX_RETRY_MS, POLL_MS, SILENCE_MS, type SocketLike } from "@/lib/crisis/feed-link";
import { PublicationCommand } from "@/lib/crisis/publication";
import { broadcastCommand, broadcastDesk, situationFeed } from "@/server/crisis/broadcast";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { activate, control } from "@/server/crisis/instance";
import { publicationCommand, publicationDesk } from "@/server/crisis/publication";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { crisisEntity, crisisInstance } from "@/server/db/crisis-schema";
import { auditEvent, delegation, systemSettings } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { executeDisplay } from "@/server/display";
import { isPublicRequestAllowed } from "@/server/ingress";

const chair = { id: 1, name: "Demo Chair" };
const T0 = Date.UTC(2027, 0, 10, 12);
const everyone = [{ audience: "public", delegations: [], level: "full" }];
const headline = [{ audience: "public", delegations: [], level: "headline", shown: { title: "Reports from the north" } }];

let db: Db;
let instanceId: number;
let secretTitle: string;
let secretId: string;

function world(path = ":memory:", mode: "live" | "rehearsal" = "live") {
  db = openDatabase(path);
  migrateDatabase(db);
  seedDemo(db);
  instanceId = activate(db, chair, { scenarioId: createDevScenario(db), mode, simulationStart: 0 }, T0);
}

const instance = () => db.select().from(crisisInstance).get()!;
const desk = (now = T0) => {
  const d = broadcastDesk(db, now);
  if (!d.available) throw new Error("No desk");
  return d;
};
const feed = (now = T0) => situationFeed(db, now);
type Loose = Record<string, unknown> & { type: string };
function run(command: Loose, now = T0) {
  const unchecked = ["freeze", "unfreeze", "replay", "sequence.stop"].includes(command.type);
  broadcastCommand(db, chair, BroadcastCommand.parse(unchecked ? command : { expectedRevision: desk(now).revision, ...command }), now);
}
const compose = (scene: object = {}, rest: object = {}, now = T0) => run({ type: "preview.save", programme: Programme.parse({ ...rest, scene }) }, now);
const take = (now = T0) => run({ type: "take" }, now);

function publish(changes: object[]) {
  const pub = (command: object) => publicationCommand(db, chair, instanceId, PublicationCommand.parse(command), T0);
  const packageId = pub({ type: "package.create", title: "Update" }).packageId!;
  const pack = () => publicationDesk(db, T0)!.packages.find((p) => p.id === packageId)!;
  for (const change of changes) pub({ packageId, expectedRevision: pack().revision, ...change });
  const check = pack().validation!;
  pub({ type: "package.publish", packageId, expectedRevision: pack().revision, fingerprint: check.fingerprint, acknowledged: check.warnings });
}
const article = (title: string, extra: object = {}, disclosure: unknown = everyone, entityId?: string) => ({
  type: "item.save",
  kind: "publication",
  entityId,
  data: { title, body: `${title} body.`, byline: "", locationIds: [], relatedIds: [], category: "bulletin", ...extra },
  disclosure,
});
const idOf = (title: string) => feed().items.find((i) => i.title === title)!.id;

beforeEach(() => {
  world();
  // Something the public is not given, to look for in everything that leaves. Not a national
  // profile: its title is a country name, which the speakers list rightly shows.
  const rows = db.select().from(crisisEntity).where(eq(crisisEntity.kind, "intelligence")).all();
  const hidden = rows.find((r) => !(JSON.parse(r.disclosure) as { audience: string }[]).some((d) => d.audience === "public"))!;
  const data = JSON.parse(hidden.data) as { title?: string; name?: string };
  secretTitle = (data.title ?? data.name)!;
  secretId = hidden.id;
});

describe("public-data isolation", () => {
  it("sends the projector nothing the public was not given", () => {
    compose({ kind: "briefing", heading: "Draft heading only" });
    const sent = JSON.stringify(feed());
    for (const leak of [secretTitle, secretId, "Draft heading only", "presets", "preview", "sequence", "delegationId", "boardNote"]) expect(sent, leak).not.toContain(leak);
  });

  it("refuses to compose with anything unpublished", () => {
    expect(() => compose({ articleIds: [secretId] })).toThrow(/not public/);
    expect(() => compose({ pinId: secretId })).toThrow(/not public/);
    expect(() => run({ type: "replay", pinId: secretId })).toThrow(/not public/);
    expect(desk().choices.map((c) => c.id)).not.toContain(secretId);
  });

  it("does not put unpublished drafts, unpublished packages or speakers in the feed", () => {
    const pub = (command: object) => publicationCommand(db, chair, instanceId, PublicationCommand.parse(command), T0);
    const packageId = pub({ type: "package.create", title: "Held package" }).packageId!;
    pub({ packageId, expectedRevision: 1, ...article("Unpublished bombshell", { marquee: "Unpublished line" }) });
    const [first] = db.select().from(delegation).orderBy(asc(delegation.id)).all();
    run({ type: "speakers.add", delegationId: first!.id });
    const sent = JSON.stringify(feed());
    for (const leak of ["Unpublished", "Held package", first!.name]) expect(sent, leak).not.toContain(leak);
  });

  it("drops a release that is withdrawn, from the live picture and from a frozen one", () => {
    publish([article("Soon withdrawn", { marquee: "Withdrawn line", breaking: true })]);
    const entityId = idOf("Soon withdrawn");
    compose({ kind: "spotlight", articleIds: [entityId], pinId: entityId }, { autoBreaking: true });
    take();
    run({ type: "freeze" });
    expect(feed()).toMatchObject({ articles: [entityId], banner: { text: "Soon withdrawn" } });
    publish([{ type: "item.retire", entityId }]);
    const held = JSON.stringify(feed());
    expect(held).not.toContain("Withdrawn line");
    expect(held).not.toContain("Soon withdrawn");
    expect(held).not.toContain(entityId);
    run({ type: "unfreeze" });
    expect(JSON.stringify(feed())).not.toContain(entityId);
  });

  it("cuts a frozen picture back when a release is reduced", () => {
    publish([article("Full story")]);
    const entityId = idOf("Full story");
    compose({ kind: "spotlight", articleIds: [entityId] });
    take();
    run({ type: "freeze" });
    publish([article("Full story", {}, headline, entityId)]);
    const held = feed();
    expect(JSON.stringify(held)).not.toContain("Full story body.");
    expect(held.articles).toEqual([]);
  });

  it("is reachable only on the private listener", () => {
    for (const path of ["/api/display/crisis", "/display/situation", "/api/eb/crisis/broadcast", "/crisis/broadcast"])
      for (const method of ["GET", "POST"]) expect(isPublicRequestAllowed(method, path), path).toBe(false);
  });

  it("gives a rehearsal and a concluded crisis nothing", () => {
    world(":memory:", "rehearsal");
    expect(feed()).toMatchObject({ status: "none", items: [], marquee: [] });
    expect(() => broadcastCommand(db, chair, { type: "freeze" }, T0)).toThrow(/no live crisis/);
    world();
    control(db, chair, { type: "conclude", instanceId, expectedRevision: instance().revision }, T0);
    expect(feed()).toMatchObject({ status: "concluded", items: [], speakers: null });
  });
});

describe("preview, live, freeze and blank", () => {
  it("changes the wall only when preview is taken", () => {
    compose({ kind: "intermission", heading: "Coffee", minutes: 10 });
    expect(feed().scene.kind).toBe("map");
    expect(desk().previewFeed.scene.kind).toBe("intermission");
    take(T0 + 1000);
    expect(feed(T0 + 1000).scene).toMatchObject({ kind: "intermission", heading: "Coffee", returnAt: T0 + 1000 + 600_000 });
  });

  it("refuses a change made against what another chair has since altered", () => {
    const seen = desk().revision;
    compose({ kind: "orbital" });
    expect(() => broadcastCommand(db, chair, { type: "take", expectedRevision: seen }, T0)).toThrow(/changed before/);
    expect(feed().scene.kind).toBe("map");
  });

  it("holds the picture while the world moves on, and releases it", () => {
    publish([article("Before", { marquee: "Before line" })]);
    run({ type: "freeze" });
    publish([article("After", { marquee: "After line" })]);
    expect(feed().items.map((i) => i.title)).toContain("Before");
    expect(feed().items.map((i) => i.title)).not.toContain("After");
    expect(feed().marquee.map((m) => m.text)).toEqual(["Before line"]);
    run({ type: "unfreeze" });
    expect(feed().marquee.map((m) => m.text)).toContain("After line");
  });

  it("blanks over everything, keeps the preview, and comes back where it was", () => {
    compose({ kind: "countdown" });
    take();
    executeDisplay(db, chair, { type: "blank" }, T0);
    expect(feed()).toMatchObject({ blank: true, items: [], marquee: [], banner: null, title: "" });
    expect(desk().previewFeed.blank).toBe(false);
    expect(() => run({ type: "freeze" })).toThrow(/blanked/);
    executeDisplay(db, chair, { type: "restore", expectedRevision: desk().displayRevision }, T0);
    expect(feed().scene.kind).toBe("countdown");
  });

  it("runs the marquee from the Board's lines and released articles, and raises banners only when told", () => {
    publish([article("Flash", { marquee: "Flash line", breaking: true })]);
    expect(feed().banner).toBeNull();
    compose({}, { marquee: { lines: [{ text: "Session resumes at ten" }] }, autoBreaking: true });
    take();
    expect(feed().marquee.map((m) => m.text)).toEqual(["Session resumes at ten", "Flash line"]);
    expect(feed().banner).toEqual({ text: "Flash" });
    compose({}, { marquee: { articles: false }, banner: { text: "Typed by the chair" } });
    take();
    expect(feed()).toMatchObject({ marquee: [], banner: { text: "Typed by the chair" } });
  });

  it("records what reached the wall, and not the composing", () => {
    compose({ kind: "orbital" });
    take();
    const actions = db.select().from(auditEvent).all().map((a) => a.action).filter((a) => a.startsWith("situation."));
    expect(actions).toEqual(["situation.take"]);
  });

  it("keeps camera presets and replays", () => {
    const camera = { center: [10, 20] as [number, number], zoom: 4, bearing: 0, pitch: 0 };
    run({ type: "preset.save", name: "Strait", camera });
    run({ type: "preset.save", name: "Strait", camera: { ...camera, zoom: 5 } });
    expect(desk().presets).toEqual([{ name: "Strait", camera: { ...camera, zoom: 5 } }]);
    run({ type: "preset.remove", name: "Strait" });
    expect(desk().presets).toEqual([]);
    run({ type: "replay", pinId: null });
    run({ type: "replay", pinId: null });
    expect(feed().replay).toEqual({ nonce: 2, pinId: null });
  });
});

describe("scene transitions", () => {
  it("moves between every scene and draws each one", () => {
    publish([article("Headline story")]);
    const entityId = idOf("Headline story");
    control(db, chair, { type: "channel.open", instanceId, expectedRevision: instance().revision, channel: "directive", minutes: 5 }, T0);
    const [first, second] = db.select().from(delegation).orderBy(asc(delegation.id)).all();
    for (const d of [first!, second!]) run({ type: "speakers.add", delegationId: d.id });
    run({ type: "speakers.next" });
    const expected: Record<SceneKind, string> = {
      map: "Headline story",
      spotlight: "Headline story body.",
      briefing: "Headline story",
      orbital: "Orbital view",
      speakers: first!.name,
      countdown: "5:00",
      intermission: "Return at",
    };
    // There and back again, so that every change between neighbours is made both ways.
    const kinds = Object.keys(SCENES) as SceneKind[];
    for (const kind of [...kinds, ...[...kinds].reverse()]) {
      compose({ kind, articleIds: [entityId], minutes: 5 });
      take();
      const sent = feed();
      expect(sent.scene.kind).toBe(kind);
      expect(sent.speakers === null, kind).toBe(kind !== "speakers");
      const markup = renderToStaticMarkup(createElement(Stage, { feed: sent }));
      expect(markup, kind).toContain(`data-scene="${kind}"`);
      expect(markup, kind).toContain(expected[kind]);
      expect(markup, kind).not.toContain(secretTitle);
    }
  });

  it("keeps the speakers' time on the server", () => {
    const [first, second] = db.select().from(delegation).orderBy(asc(delegation.id)).all();
    run({ type: "speakers.set", title: "Heads of delegation", seconds: 60 });
    run({ type: "speakers.add", delegationId: first!.id });
    run({ type: "speakers.add", delegationId: second!.id });
    expect(() => run({ type: "speakers.add", delegationId: second!.id })).toThrow(/already/);
    run({ type: "speakers.move", key: desk().speakers.entries[1]!.key, by: -1 });
    run({ type: "speakers.next" });
    run({ type: "speakers.timer", action: "start" });
    run({ type: "speakers.timer", action: "pause" }, T0 + 25_000);
    run({ type: "speakers.extend", seconds: 30 });
    compose({ kind: "speakers" });
    take();
    expect(feed().speakers).toMatchObject({ title: "Heads of delegation", current: second!.name, next: [first!.name], clock: { durationMs: 60_000, extensionMs: 30_000, spentMs: 25_000, startedAt: null } });
  });

  it("runs a sequence only once started, and returns to the taken scene when it ends", () => {
    for (const [kind, seconds] of [["orbital", 20], ["countdown", 40]] as const) {
      compose({ kind });
      run({ type: "sequence.add", seconds });
    }
    expect(feed(T0 + 3_600_000).scene.kind).toBe("map");
    run({ type: "sequence.start", loop: false });
    expect(feed(T0 + 1000)).toMatchObject({ scene: { kind: "orbital" }, nextChangeAt: T0 + 20_000 });
    expect(feed(T0 + 20_000).scene.kind).toBe("countdown");
    expect(feed(T0 + 61_000)).toMatchObject({ scene: { kind: "map" }, nextChangeAt: null });
    run({ type: "sequence.start", loop: true });
    expect(feed(T0 + 60_000 * 1000 + 5000).scene.kind).toBe("orbital");
    expect(() => run({ type: "sequence.remove", index: 0 })).toThrow(/Stop/);
    take();
    expect(desk().sequence.startedAt).toBeNull();
    expect(stepAt([], T0, true, T0)).toBeNull();
  });
});

describe("recovery and long running", () => {
  it("is as it was after the server restarts", () => {
    const folder = mkdtempSync(join(tmpdir(), "situation-"));
    const path = join(folder, "committee.db");
    world(path);
    publish([article("Kept")]);
    compose({ kind: "orbital" });
    run({ type: "sequence.add", seconds: 30 });
    compose({ kind: "countdown" });
    take();
    run({ type: "sequence.start", loop: true });
    const before = feed(T0 + 7000);
    db.$client.close();
    db = openDatabase(path);
    expect(feed(T0 + 7000)).toEqual(before);
    db.$client.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it("starts clean rather than showing something odd if its stored state cannot be read", () => {
    compose({ kind: "orbital" });
    take();
    db.update(systemSettings).set({ value: "{nonsense" }).where(eq(systemSettings.key, "situation.state")).run();
    expect(feed().scene.kind).toBe("map");
  });

  it("does not grow through hundreds of operations", () => {
    publish([article("Standing story")]);
    const size = () => db.select().from(systemSettings).where(eq(systemSettings.key, "situation.state")).get()!.value.length;
    const cycle = (i: number) => {
      const now = T0 + i * 60_000;
      compose({ kind: i % 2 ? "orbital" : "map" }, {}, now);
      take(now);
      run({ type: "freeze" }, now);
      run({ type: "replay", pinId: null }, now);
      run({ type: "unfreeze" }, now);
      return JSON.stringify({ ...feed(now), now: 0, replay: null }).length;
    };
    const first = [cycle(1), cycle(2)];
    const stored = size();
    for (let i = 3; i <= 300; i++) expect(cycle(i)).toBe(first[(i - 1) % 2]);
    expect(size()).toBeLessThan(stored + 20);
  }, 60_000);
});

describe("the projector's link", () => {
  type Feed = { now: number; nextChangeAt: number | null; n: number };
  const sockets: (SocketLike & { closed: boolean; say: (type: string) => void })[] = [];
  const seen: number[] = [];
  const lost: boolean[] = [];
  let n = 0;
  let status = 200;
  let unpaired = 0;
  let nextChangeAt: number | null = null;
  let link: { refresh: () => Promise<void>; stop: () => void };

  const start = (load = async () => (status === 0 ? null : { status, body: status === 200 ? { now: Date.now(), nextChangeAt, n: ++n } : undefined })) => {
    link = connectFeed<Feed>({
      load,
      open: () => {
        const socket = { onmessage: null, onclose: null, closed: false, close: () => void (socket.closed = true), say: (type: string) => (socket as SocketLike).onmessage?.({ data: JSON.stringify({ type }) }) } as (typeof sockets)[number];
        sockets.push(socket);
        return socket;
      },
      onFeed: (f) => seen.push(f.n),
      onLost: (v) => lost.push(v),
      onUnpaired: () => unpaired++,
    });
  };
  const socket = () => sockets.at(-1)!;
  const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(() => {
    vi.useFakeTimers();
    sockets.length = seen.length = lost.length = 0;
    n = unpaired = 0;
    status = 200;
    nextChangeAt = null;
  });
  afterEach(() => {
    link.stop();
    vi.useRealTimers();
  });

  it("asks when told, and catches up after reconnecting", async () => {
    start();
    socket().say("ready");
    socket().say("changed");
    socket().say("beat");
    await tick(0);
    expect(seen).toEqual([1, 2]);
    socket().onclose!({ code: 1006 });
    expect(lost.at(-1)).toBe(true);
    await tick(1000);
    expect(sockets).toHaveLength(2);
    socket().say("ready");
    await tick(0);
    expect(lost.at(-1)).toBe(false);
  });

  it("gives up on a silent link and backs off, never for longer than the limit", async () => {
    start();
    await tick(SILENCE_MS);
    expect(sockets[0]!.closed).toBe(true);
    for (let i = 0; i < 8; i++) {
      await tick(MAX_RETRY_MS);
      socket().onclose?.({ code: 1006 });
    }
    const made = sockets.length;
    await tick(MAX_RETRY_MS);
    expect(sockets.length).toBeGreaterThan(made);
  });

  it("keeps polling while the socket is down and marks an unreachable server", async () => {
    start();
    status = 0;
    await tick(POLL_MS);
    expect(lost.at(-1)).toBe(true);
    status = 200;
    await tick(POLL_MS);
    expect(lost.at(-1)).toBe(false);
  });

  it("asks again at the moment the next change falls due", async () => {
    nextChangeAt = Date.now() + 1500;
    start();
    socket().say("ready");
    await tick(0);
    nextChangeAt = null;
    await tick(1600);
    expect(seen).toEqual([1, 2]);
  });

  it("ignores an answer overtaken by a later one", async () => {
    const answers: ((n: number) => void)[] = [];
    start(() => new Promise((done) => answers.push((value) => done({ status: 200, body: { now: 0, nextChangeAt: null, n: value } }))));
    socket().say("changed");
    socket().say("changed");
    answers[1]!(2);
    await tick(0);
    answers[0]!(1);
    await tick(0);
    expect(seen).toEqual([2]);
  });

  it("leaves when the pairing ends", async () => {
    start();
    status = 401;
    socket().say("changed");
    await tick(0);
    socket().onclose!({ code: 4001 });
    expect(unpaired).toBe(2);
  });

  it("runs for a day with drops all along without piling up timers, and stops clean", async () => {
    start();
    socket().say("ready");
    for (let hour = 0; hour < 24; hour++) {
      for (let i = 0; i < 360; i++) {
        socket().say("beat");
        await tick(10_000);
      }
      socket().onclose!({ code: 1006 });
      await tick(1000);
      socket().say("ready");
    }
    expect(sockets).toHaveLength(25);
    expect(sockets.slice(0, -1).every((s) => s.closed)).toBe(true);
    // The poll and the silence watchdog; nothing else outlives its use.
    expect(vi.getTimerCount()).toBeLessThanOrEqual(2);
    link.stop();
    expect(vi.getTimerCount()).toBe(0);
  }, 60_000);
});
