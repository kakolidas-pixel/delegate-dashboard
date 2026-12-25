/** What the Directorate's frame is told and what it may ask for. */
import { z } from "zod";

/**
 * Where the Board says the crisis has got to. A marker for the two chairs: it
 * opens nothing, closes nothing and forces no order.
 */
export const STAGES = {
  unstated: "Not stated",
  update: "Crisis update published",
  submissions: "Submissions open",
  negotiation: "Negotiation and drafting",
  closed: "Submissions closed",
  collation: "Collation",
  adjudication: "Adjudication",
  revisions: "Preparing world revisions",
  intervention: "Parliamentary intervention",
} as const;
export type Stage = keyof typeof STAGES;
const STAGE_IDS = Object.keys(STAGES) as [Stage, ...Stage[]];

export const LAYOUTS = { split: "Map and workspace", map: "Map only", workspace: "Workspace only" } as const;
export type Layout = keyof typeof LAYOUTS;

const PREFERENCE_FIELDS = {
  layout: z.enum(["split", "map", "workspace"]),
  /** The map's share of the width when both are shown, in percent. */
  mapShare: z.number().int().min(30).max(70),
  shortcuts: z.boolean(),
  lastWorkspace: z.string().max(40),
};
/** One chair's own arrangement. Kept on the server, so it follows them between machines. */
export const Preferences = z.strictObject({
  layout: PREFERENCE_FIELDS.layout.default("split"),
  mapShare: PREFERENCE_FIELDS.mapShare.default(52),
  shortcuts: PREFERENCE_FIELDS.shortcuts.default(true),
  lastWorkspace: PREFERENCE_FIELDS.lastWorkspace.default(""),
});
export type Preferences = z.output<typeof Preferences>;
/** A change to some of them. No defaults here: what is not named stays as it was. */
const PreferencePatch = z.strictObject(PREFERENCE_FIELDS).partial();

export const DirectorateCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("stage.set"), instanceId: z.number().int().positive(), stage: z.enum(STAGE_IDS), expectedRevision: z.number().int().min(0) }),
  z.strictObject({ type: z.literal("prefs.save"), prefs: PreferencePatch }),
  z.strictObject({ type: z.literal("backup.run") }),
]);
export type DirectorateCommand = z.input<typeof DirectorateCommand>;

/** A newer snapshot than this is current; older is stale. A conference day is long. */
export const BACKUP_STALE_MS = 3 * 60 * 60_000;

/** Which workspace a record is edited in. */
export const WORKSPACE_OF_KIND: Record<string, string> = {
  national_profile: "nations",
  formation: "nations",
  equipment: "nations",
  geo_feature: "world",
  effect: "world",
  intelligence: "intelligence",
  intel_capability: "intelligence",
  space_asset: "systems",
  cyber_system: "systems",
  economy: "governance",
  domestic: "governance",
  publication: "publications",
  adjudication: "adjudication",
  development: "adjudication",
  event: "events",
  diplomatic: "diplomacy",
  external_actor: "diplomacy",
};

export type Target = { type: "record" | "nation" | "document" | "case" | "package"; id: string };
export type Hit = Target & { title: string; detail: string };
