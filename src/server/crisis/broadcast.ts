/**
 * The Situation Room's state: preview, live, freeze, presets, sequence and the
 * Presidential Speakers List. It has its own revision and changes nothing in the
 * world. The feed is built from the public view and from nothing else.
 */
import { asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { BroadcastCommand, isArticle, Programme, resolveProgramme, Scene, SituationFeed, stepAt, type Speakers } from "../../lib/crisis/broadcast";
import type { Item } from "../../lib/crisis/views";
import { newTimer, reset, start, stop, type Timer } from "../../lib/procedure/timer";
import { CameraSchema } from "../../lib/geo/prefs";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { delegation, systemSettings } from "../db/schema";
import { readDisplayState } from "../display";
import type { Actor } from "../proceedings";
import type { Reader, Tx } from "./changes";
import { refuse, stale } from "./errors";
import { liveInstance } from "./instance";
import { projectorView, worldFor } from "./view";

const KEY = "situation.state";
const FROZEN_KEY = "situation.frozen";
export const MAX_STEPS = 20;
export const MAX_PRESETS = 24;
export const MAX_SPEAKERS = 60;

const TimerState = z.custom<Timer>((v) => typeof v === "object" && v !== null && "durationMs" in v);
const State = z.object({
  instanceId: z.number(),
  preview: Programme.prefault({}),
  live: Programme.prefault({}),
  frozen: z.boolean().default(false),
  replay: z.object({ nonce: z.number(), pinId: z.string().nullable() }).prefault({ nonce: 0, pinId: null }),
  presets: z.array(z.object({ name: z.string(), camera: CameraSchema })).default([]),
  sequence: z
    .object({ steps: z.array(z.object({ scene: Scene, seconds: z.number() })).default([]), startedAt: z.number().nullable().default(null), loop: z.boolean().default(false) })
    .prefault({}),
  speakers: z
    .object({
      title: z.string().default("Presidential Speakers List"),
      seconds: z.number().default(90),
      nextKey: z.number().default(1),
      entries: z.array(z.object({ key: z.number(), delegationId: z.number() })).default([]),
      current: z.object({ key: z.number(), delegationId: z.number() }).nullable().default(null),
      timer: TimerState.nullable().default(null),
    })
    .prefault({}),
});
export type SituationState = z.output<typeof State>;

const read = (db: Reader, key: string) => db.select().from(systemSettings).where(eq(systemSettings.key, key)).get();
const json = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
};
function write(tx: Tx, key: string, value: unknown, revision: number, now: number) {
  const row = { value: JSON.stringify(value), revision, updatedAt: new Date(now) };
  tx.insert(systemSettings).values({ key, ...row }).onConflictDoUpdate({ target: systemSettings.key, set: row }).run();
}

/** A new crisis starts with a clean screen; nothing carries over from the last one. */
export function readSituation(db: Reader, instanceId: number): SituationState & { revision: number } {
  const row = read(db, KEY);
  const parsed = State.safeParse(json(row?.value));
  const state = parsed.success && parsed.data.instanceId === instanceId ? parsed.data : State.parse({ instanceId });
  return { ...state, revision: row?.revision ?? 0 };
}

const roster = (db: Reader) => db.select({ id: delegation.id, name: delegation.name }).from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.name)).all();

function speakersFor(db: Reader, state: SituationState): Speakers {
  const names = new Map(roster(db).map((d) => [d.id, d.name]));
  const { title, current, entries, timer } = state.speakers;
  return {
    title,
    current: current ? (names.get(current.delegationId) ?? null) : null,
    next: entries.flatMap((e) => names.get(e.delegationId) ?? []),
    clock: current && timer ? { durationMs: timer.durationMs, extensionMs: timer.extensionMs, spentMs: timer.spentMs, startedAt: timer.startedAt } : null,
  };
}

type World = ReturnType<typeof projectorView>;

function compose(db: Reader, state: SituationState, programme: Programme, world: World, nextChangeAt: number | null): SituationFeed {
  const resolved = resolveProgramme(programme, world.items);
  const returnAt = resolved.scene.kind === "intermission" ? resolved.scene.returnAt : null;
  const changes = [nextChangeAt, returnAt && returnAt > world.now ? returnAt : null].filter((t): t is number => t !== null);
  const pinId = state.replay.pinId;
  return SituationFeed.parse({
    ...world,
    ...resolved,
    speakers: resolved.scene.kind === "speakers" ? speakersFor(db, state) : null,
    replay: { nonce: state.replay.nonce, pinId: pinId && world.items.some((i) => i.id === pinId) ? pinId : null },
    nextChangeAt: changes.length ? Math.min(...changes) : null,
  });
}

/** What the live screen shows now: the taken programme, or the step a sequence has reached. */
function onAir(state: SituationState, now: number): { programme: Programme; nextChangeAt: number | null } {
  const { steps, startedAt, loop } = state.sequence;
  const at = startedAt === null ? null : stepAt(steps, startedAt, loop, now);
  return at ? { programme: { ...state.live, scene: steps[at.index]!.scene }, nextChangeAt: at.endsAt } : { programme: state.live, nextChangeAt: null };
}

const empty = (world: World): SituationFeed =>
  SituationFeed.parse({ ...world, scene: {}, banner: null, marquee: [], articles: [], speakers: null, replay: { nonce: 0, pinId: null }, nextChangeAt: null });

const LEVELS = { headline: 0, approximate: 1, redacted: 2, full: 3 } as const;
/**
 * The held picture, less anything since withdrawn. A release that has been cut
 * back is replaced by what the public has now.
 */
export function thaw(held: Item[], current: Item[]): Item[] {
  const now = new Map(current.map((i) => [i.id, i]));
  return held.flatMap((item) => {
    const latest = now.get(item.id);
    if (!latest) return [];
    return [LEVELS[latest.level] < LEVELS[item.level] ? latest : item];
  });
}

/** Exactly what the projector is sent. Read in one transaction, so it is one moment's picture. */
export function situationFeed(db: Db, now = Date.now()): SituationFeed {
  return db.transaction(() => {
    const world = projectorView(db, now);
    const c = liveInstance(db);
    if (world.blank || !c || c.status === "concluded") return empty(world);
    const state = readSituation(db, c.id);
    const air = onAir(state, now);
    if (state.frozen) {
      const held = SituationFeed.safeParse(json(read(db, FROZEN_KEY)?.value));
      if (held.success) {
        const items = thaw(held.data.items, world.items);
        const has = new Set(items.map((i) => i.id));
        // A release cut back to a notice is no longer an article.
        const articles = new Set(items.filter(isArticle).map((i) => i.id));
        // Article lines are taken again from what survived; the Board's own lines are held as they were.
        const marquee = held.data.marquee.filter((m) => !held.data.items.some((i) => i.data?.marquee === m.text) || items.some((i) => i.data?.marquee === m.text));
        const auto = held.data.banner && held.data.items.find((i) => i.title === held.data.banner!.text);
        const { scene } = held.data;
        return SituationFeed.parse({
          ...held.data,
          now,
          status: world.status,
          // Deadlines and clocks stay true under a held picture.
          open: world.open,
          simulation: world.simulation,
          items,
          marquee,
          banner: auto && !articles.has(auto.id) ? null : held.data.banner,
          articles: held.data.articles.filter((a) => articles.has(a)),
          scene: { ...scene, articleIds: scene.articleIds.filter((a) => articles.has(a)), pinId: scene.pinId && has.has(scene.pinId) ? scene.pinId : null },
          speakers: scene.kind === "speakers" ? speakersFor(db, state) : null,
          nextChangeAt: null,
        });
      }
    }
    return compose(db, state, air.programme, world, air.nextChangeAt);
  });
}

/** The Board's console: both pictures as the projector would draw them, and what may be chosen. */
export function broadcastDesk(db: Db, now = Date.now()) {
  return db.transaction(() => {
    const c = liveInstance(db);
    const { blank, revision: displayRevision } = readDisplayState(db);
    if (!c || c.status === "concluded") return { available: false as const, blank, displayRevision };
    const world = projectorView(db, now);
    const state = readSituation(db, c.id);
    // The preview is drawn even while the wall is blanked.
    const unblanked: World = blank ? { ...world, blank: false, status: c.status, title: c.title, items: publicItems(db, now) } : world;
    return {
      available: true as const,
      now,
      blank,
      displayRevision,
      revision: state.revision,
      preview: state.preview,
      live: state.live,
      frozen: state.frozen,
      presets: state.presets,
      sequence: { ...state.sequence, at: state.sequence.startedAt === null ? null : (stepAt(state.sequence.steps, state.sequence.startedAt, state.sequence.loop, now)?.index ?? null) },
      speakers: state.speakers,
      delegations: roster(db),
      previewFeed: compose(db, state, state.preview, unblanked, null),
      liveFeed: situationFeed(db, now),
      choices: unblanked.items.map((i) => ({ id: i.id, title: i.title, kind: i.kind, article: isArticle(i) })),
    };
  });
}
export type BroadcastDesk = ReturnType<typeof broadcastDesk>;

function publicItems(db: Db, now: number): Item[] {
  const c = liveInstance(db);
  return c ? worldFor(db, c.id, { kind: "public" }, now) : [];
}

/** Every identifier a programme names must be public when it is saved or taken. */
function checkPublic(scene: Scene, items: Item[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  if (scene.articleIds.some((a) => !byId.has(a) || !isArticle(byId.get(a)!))) refuse("A chosen article is not public. Choose it again from the list.");
  if (scene.pinId && !byId.has(scene.pinId)) refuse("The chosen event is not public. Choose it again from the list.");
}
const stamped = (scene: Scene, now: number): Scene => ({ ...scene, returnAt: scene.kind === "intermission" && scene.minutes ? now + scene.minutes * 60_000 : null });

export function broadcastCommand(db: Db, actor: Actor, command: BroadcastCommand, now = Date.now()) {
  db.transaction(
    (tx) => {
      const c = liveInstance(tx);
      if (!c || c.status === "concluded") refuse("There is no live crisis. A rehearsal never reaches the Situation Room.");
      const full = readSituation(tx, c!.id);
      const { revision, ...state } = full;
      if ("expectedRevision" in command && command.expectedRevision !== revision) throw stale();
      const speakers = state.speakers;
      let detail: object = {};

      switch (command.type) {
        case "preview.save":
          checkPublic(command.programme.scene, publicItems(db, now));
          state.preview = command.programme;
          break;
        case "take":
          checkPublic(state.preview.scene, publicItems(db, now));
          state.live = { ...state.preview, scene: stamped(state.preview.scene, now) };
          state.sequence.startedAt = null;
          // Taking means "show this": a held picture would contradict it.
          state.frozen = false;
          detail = { scene: state.live.scene.kind, banner: state.live.banner?.text, lines: state.live.marquee.lines.map((l) => l.text), heading: state.live.scene.heading };
          break;
        case "freeze": {
          if (state.frozen) return;
          if (readDisplayState(tx).blank) refuse("The wall is blanked. Restore it before freezing.");
          write(tx, FROZEN_KEY, situationFeed(db, now), revision + 1, now);
          state.frozen = true;
          break;
        }
        case "unfreeze":
          if (!state.frozen) return;
          state.frozen = false;
          break;
        case "replay":
          if (command.pinId && !publicItems(db, now).some((i) => i.id === command.pinId)) refuse("That event is not public.");
          state.replay = { nonce: state.replay.nonce + 1, pinId: command.pinId };
          break;
        case "preset.save": {
          const others = state.presets.filter((p) => p.name !== command.name);
          if (others.length >= MAX_PRESETS) refuse("Remove a preset before saving another.");
          state.presets = [...others, { name: command.name, camera: command.camera }];
          break;
        }
        case "preset.remove":
          state.presets = state.presets.filter((p) => p.name !== command.name);
          break;
        case "sequence.add":
          if (state.sequence.startedAt !== null) refuse("Stop the sequence before changing it.");
          if (state.sequence.steps.length >= MAX_STEPS) refuse(`A sequence holds ${MAX_STEPS} steps.`);
          checkPublic(state.preview.scene, publicItems(db, now));
          state.sequence.steps.push({ scene: state.preview.scene, seconds: command.seconds });
          break;
        case "sequence.remove":
          if (state.sequence.startedAt !== null) refuse("Stop the sequence before changing it.");
          state.sequence.steps.splice(command.index, 1);
          break;
        case "sequence.start":
          if (!state.sequence.steps.length) refuse("Add at least one step first.");
          state.sequence = { ...state.sequence, startedAt: now, loop: command.loop };
          state.frozen = false;
          break;
        case "sequence.stop":
          if (state.sequence.startedAt === null) return;
          state.sequence.startedAt = null;
          break;
        case "speakers.set":
          speakers.title = command.title;
          speakers.seconds = command.seconds;
          break;
        case "speakers.add":
          if (!roster(tx).some((d) => d.id === command.delegationId)) refuse("That delegation is not on the roster.");
          if (speakers.entries.some((e) => e.delegationId === command.delegationId)) refuse("That delegation is already on the list.");
          if (speakers.entries.length >= MAX_SPEAKERS) refuse("The list is full.");
          speakers.entries.push({ key: speakers.nextKey++, delegationId: command.delegationId });
          break;
        case "speakers.remove":
          speakers.entries = speakers.entries.filter((e) => e.key !== command.key);
          break;
        case "speakers.move": {
          const i = speakers.entries.findIndex((e) => e.key === command.key);
          const j = i + command.by;
          if (i < 0 || j < 0 || j >= speakers.entries.length) return;
          [speakers.entries[i], speakers.entries[j]] = [speakers.entries[j]!, speakers.entries[i]!];
          break;
        }
        case "speakers.next": {
          const next = speakers.entries.shift() ?? null;
          speakers.current = next;
          speakers.timer = next ? newTimer("presidential", speakers.title, speakers.seconds, next.delegationId) : null;
          break;
        }
        case "speakers.timer": {
          const timer = speakers.timer ?? refuse("Call a speaker first.");
          if (command.action === "reset") reset(timer!);
          else if (command.action === "start") {
            if (timer!.startedAt !== null) return;
            start(timer!, now);
          } else {
            if (timer!.startedAt === null) return;
            stop(timer!, now, "paused");
          }
          break;
        }
        case "speakers.extend":
          (speakers.timer ?? refuse("Call a speaker first."))!.extensionMs += command.seconds * 1000;
          break;
        case "speakers.clear":
          Object.assign(speakers, { entries: [], current: null, timer: null });
          break;
      }

      write(tx, KEY, state, revision + 1, now);
      // Composing in preview puts nothing on the wall, so only what can reach it is recorded.
      if (command.type !== "preview.save")
        recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: `situation.${command.type}`, detail: { instanceId: c!.id, ...detail } });
    },
    { behavior: "immediate" },
  );
}
