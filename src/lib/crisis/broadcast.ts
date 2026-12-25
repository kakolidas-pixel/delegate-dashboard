/**
 * The Live Situation Room. The Board composes a programme in preview and takes it
 * live; the server resolves the live one against public matter only and sends
 * that. Shared by the server and the screens.
 */
import { z } from "zod";
import { CameraSchema, type Camera } from "../geo/prefs";
import { THEME_IDS } from "../geo/themes";
import { broadcastOf } from "./publication";
import { id } from "./types";
import { ProjectorView, type Item } from "./views";

export const SCENES = {
  map: "World map",
  spotlight: "Article spotlight",
  briefing: "Crisis briefing",
  orbital: "Orbital view",
  speakers: "Presidential Speakers List",
  countdown: "Submission countdown",
  intermission: "Intermission",
} as const;
export type SceneKind = keyof typeof SCENES;
const SCENE_KEYS = Object.keys(SCENES) as [SceneKind, ...SceneKind[]];

const view = (lng: number, lat: number, zoom: number): Camera => ({ center: [lng, lat], zoom, bearing: 0, pitch: 0 });
/** Real geography only. Anything about the scenario is saved by the Board as its own preset. */
export const BUILT_IN_PRESETS: { name: string; camera: Camera }[] = [
  { name: "World", camera: view(15, 22, 1.4) },
  { name: "Europe", camera: view(15, 52, 3.4) },
  { name: "Africa", camera: view(20, 3, 2.7) },
  { name: "West Asia", camera: view(48, 30, 3.6) },
  { name: "Asia and Pacific", camera: view(110, 20, 2.4) },
  { name: "Americas", camera: view(-85, 12, 1.9) },
];

export const MAX_ARTICLES = 3;
const line = z.string().trim().max(160);

export const Scene = z.strictObject({
  kind: z.enum(SCENE_KEYS).default("map"),
  /** Written by the Board for this screen. It is public the moment it is taken. */
  heading: z.string().trim().max(120).default(""),
  message: z.string().trim().max(600).default(""),
  articleIds: z.array(id).max(MAX_ARTICLES).default([]),
  /** An event pin to draw attention to. */
  pinId: id.nullable().default(null),
  /** Null frames everything released. */
  camera: CameraSchema.nullable().default(null),
  theme: z.enum(THEME_IDS).default("situation"),
  globe: z.boolean().default(false),
  quality: z.enum(["auto", "low", "standard", "cinematic"]).default("auto"),
  hidden: z.array(z.string().max(40)).max(40).default([]),
  /** Length of an intermission. */
  minutes: z.number().int().min(1).max(600).nullable().default(null),
  /** Stamped when taken. */
  returnAt: z.number().int().nullable().default(null),
});
export type Scene = z.output<typeof Scene>;

export const Programme = z.strictObject({
  scene: Scene.prefault({}),
  banner: z.strictObject({ text: line.min(1) }).nullable().default(null),
  /** Banners raised by themselves for a released article marked as breaking. Off unless the Board turns it on. */
  autoBreaking: z.boolean().default(false),
  marquee: z
    .strictObject({
      /** Include the lines written on released articles. */
      articles: z.boolean().default(true),
      lines: z.array(z.strictObject({ text: line.min(1), breaking: z.boolean().default(false) })).max(12).default([]),
    })
    .prefault({}),
  /** Articles beside the map. */
  sidebar: z.boolean().default(true),
});
export type Programme = z.output<typeof Programme>;

const revision = z.number().int().min(0);
const seconds = z.number().int().min(10).max(3600);
const name = z.string().trim().min(1).max(60);
const at = { expectedRevision: revision };

export const BroadcastCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("preview.save"), ...at, programme: Programme }),
  /** Preview goes live. Ends any running sequence. */
  z.strictObject({ type: z.literal("take"), ...at }),
  /** Never refused as stale: holding the picture may be urgent. */
  z.strictObject({ type: z.literal("freeze") }),
  z.strictObject({ type: z.literal("unfreeze") }),
  z.strictObject({ type: z.literal("replay"), pinId: id.nullable() }),
  z.strictObject({ type: z.literal("preset.save"), ...at, name, camera: CameraSchema }),
  z.strictObject({ type: z.literal("preset.remove"), ...at, name }),
  /** Adds what is in preview as the next step. */
  z.strictObject({ type: z.literal("sequence.add"), ...at, seconds }),
  z.strictObject({ type: z.literal("sequence.remove"), ...at, index: z.number().int().min(0) }),
  z.strictObject({ type: z.literal("sequence.start"), ...at, loop: z.boolean() }),
  z.strictObject({ type: z.literal("sequence.stop") }),
  z.strictObject({ type: z.literal("speakers.set"), ...at, title: name, seconds }),
  z.strictObject({ type: z.literal("speakers.add"), ...at, delegationId: z.number().int().positive() }),
  z.strictObject({ type: z.literal("speakers.remove"), ...at, key: z.number().int() }),
  z.strictObject({ type: z.literal("speakers.move"), ...at, key: z.number().int(), by: z.union([z.literal(-1), z.literal(1)]) }),
  z.strictObject({ type: z.literal("speakers.next"), ...at }),
  z.strictObject({ type: z.literal("speakers.timer"), ...at, action: z.enum(["start", "pause", "reset"]) }),
  z.strictObject({ type: z.literal("speakers.extend"), ...at, seconds: z.number().int().min(5).max(600) }),
  z.strictObject({ type: z.literal("speakers.clear"), ...at }),
]);
export type BroadcastCommand = z.output<typeof BroadcastCommand>;

const clockFacts = z.object({ durationMs: z.number(), extensionMs: z.number(), spentMs: z.number(), startedAt: z.number().nullable() });

export const Speakers = z.object({
  title: z.string(),
  current: z.string().nullable(),
  next: z.array(z.string()),
  clock: clockFacts.nullable(),
});
export type Speakers = z.output<typeof Speakers>;

/** Everything the projector is sent. Parsing strips anything not named here. */
export const SituationFeed = ProjectorView.extend({
  scene: Scene,
  banner: z.object({ text: z.string() }).nullable(),
  marquee: z.array(z.object({ text: z.string(), breaking: z.boolean() })),
  /** Public articles shown beside the map or in the scene. */
  articles: z.array(z.string()),
  speakers: Speakers.nullable(),
  replay: z.object({ nonce: z.number(), pinId: z.string().nullable() }),
  /** When to ask again without waiting to be told. */
  nextChangeAt: z.number().nullable(),
});
export type SituationFeed = z.output<typeof SituationFeed>;

export const isArticle = (item: Item) => item.kind === "publication" && Boolean(item.data);

/**
 * A programme read against what the public has. Anything not there is dropped,
 * identifier and all.
 */
export function resolveProgramme(programme: Programme, items: Item[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const { scene } = programme;
  const chosen = scene.articleIds.filter((a) => byId.has(a) && isArticle(byId.get(a)!));
  const released = broadcastOf(items);
  // With nothing chosen, the article the Board marked for the spotlight when publishing it.
  const flagged = released.spotlight && programme.sidebar && (scene.kind === "map" || scene.kind === "spotlight") ? [released.spotlight.id] : [];
  const articles = chosen.length ? chosen : flagged;
  const breaking = programme.autoBreaking
    ? items.filter((i) => isArticle(i) && i.data!.breaking === true).sort((a, b) => Number(b.data!.datedAt ?? 0) - Number(a.data!.datedAt ?? 0))[0]
    : undefined;
  return {
    scene: { ...scene, articleIds: chosen, pinId: scene.pinId && byId.has(scene.pinId) ? scene.pinId : null },
    articles: scene.kind === "map" && !programme.sidebar ? [] : articles,
    banner: programme.banner ?? (breaking ? { text: breaking.title } : null),
    marquee: [...programme.marquee.lines, ...(programme.marquee.articles ? released.marquee.map((m) => ({ text: m.line, breaking: m.breaking })) : [])],
  };
}

export type Step = { scene: Scene; seconds: number };

/** The step a running sequence has reached. Worked out from the start time, so it survives a restart. */
export function stepAt(steps: Step[], startedAt: number, loop: boolean, now: number): { index: number; endsAt: number } | null {
  const total = steps.reduce((n, s) => n + s.seconds * 1000, 0);
  if (!total) return null;
  const elapsed = Math.max(0, now - startedAt);
  if (!loop && elapsed >= total) return null;
  let into = elapsed % total;
  let index = 0;
  while (into >= steps[index]!.seconds * 1000) into -= steps[index++]!.seconds * 1000;
  return { index, endsAt: now - into + steps[index]!.seconds * 1000 };
}
