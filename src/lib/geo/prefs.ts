/** What one device remembers about one map: appearance, layers and where it was looking. */
import { z } from "zod";
import { THEME_IDS, type ThemeId } from "./themes";

export const BASE_GROUPS = {
  borders: "National borders",
  subdivisions: "States and provinces",
  settlements: "Cities and towns",
  water: "Lakes and rivers",
  names: "Names",
  relief: "Relief shading",
} as const;
export type BaseGroup = keyof typeof BASE_GROUPS;

export const CameraSchema = z.object({
  center: z.tuple([z.number().min(-540).max(540), z.number().min(-90).max(90)]),
  zoom: z.number().min(0).max(22),
  bearing: z.number(),
  pitch: z.number().min(0).max(85),
});
export type Camera = z.output<typeof CameraSchema>;

const Prefs = z.object({
  theme: z.enum(THEME_IDS),
  globe: z.boolean(),
  // "full" is what an earlier version called the standard profile.
  quality: z.preprocess((v) => (v === "full" ? "standard" : v), z.enum(["auto", "low", "standard", "cinematic"])),
  /** "reduced" stills the map even where the device does not ask for it. */
  motion: z.enum(["system", "reduced"]).default("system"),
  /** Names of base groups and overlay layers switched off. */
  hidden: z.array(z.string().max(40)).max(40),
  camera: CameraSchema.nullable(),
});
export type Prefs = z.output<typeof Prefs>;

export type Surface = "board" | "delegate" | "projector";

export const defaultPrefs = (surface: Surface): Prefs => ({
  theme: (surface === "projector" ? "situation" : "political") satisfies ThemeId,
  globe: false,
  quality: "auto",
  motion: "system",
  hidden: [],
  camera: null,
});

const key = (surface: Surface) => `secretariat.map.${surface}`;
type Store = Pick<Storage, "getItem" | "setItem">;

/** Anything unreadable, or written by an older version, is ignored. */
export function loadPrefs(surface: Surface, store: Store | undefined): Prefs {
  try {
    return Prefs.parse(JSON.parse(store?.getItem(key(surface)) ?? ""));
  } catch {
    return defaultPrefs(surface);
  }
}

export function savePrefs(surface: Surface, prefs: Prefs, store: Store | undefined) {
  try {
    store?.setItem(key(surface), JSON.stringify(prefs));
  } catch {
    // Private browsing or a full store: the map works, it just forgets.
  }
}

export type Device = { saveData?: boolean; memory?: number; cores?: number; /** A small touch screen. */ handheld?: boolean };
export type Quality = "low" | "standard" | "cinematic";

/** The low profile drops shading, the globe, high pixel density and animation. */
export function resolveQuality(chosen: Prefs["quality"], device: Device): Quality {
  if (chosen !== "auto") return chosen;
  // A phone or small tablet is asked for more before it is given the full picture.
  const floor = device.handheld ? 4 : 2;
  return device.saveData || (device.memory ?? 8) <= floor || (device.cores ?? 8) <= floor ? "low" : "standard";
}
