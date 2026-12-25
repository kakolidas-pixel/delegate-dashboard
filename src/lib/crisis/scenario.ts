/**
 * Scenario templates: settings, narrative planning, the portable package and the
 * Scenario Builder's commands. Shared by the server and the screens.
 */
import { z } from "zod";
import { id, INTERNET, KINDS, type Kind } from "./types";

const title = z.string().trim().min(1).max(200);
const prose = z.string().max(20_000).default("");

/** Items of these kinds may be held back and published by a scheduled event. */
export const HOLDABLE: readonly Kind[] = ["publication", "development", "intelligence", "effect", "geo_feature"];
/** Adjudications answer delegate documents, which a scenario does not have. */
export const SCENARIO_KINDS: readonly Kind[] = KINDS.filter((k) => k !== "adjudication");

export const ScenarioConfig = z.strictObject({
  /** The fictional date and time at which the crisis opens. */
  simulationStart: z.number().int().nullable().default(null),
  /** The simulation clock's speed when a chair starts it. */
  clockRate: z.number().min(0.1).max(1000).default(1),
  internet: z.enum(INTERNET).default("unstated"),
});
export type ScenarioConfig = z.output<typeof ScenarioConfig>;

/**
 * The Board's planning. Threads branch into possibilities; nothing selects one,
 * requires one or ends the crisis. There is deliberately no field for a national
 * objective or an ending, and the strict schema refuses one.
 */
export const Narrative = z.strictObject({
  /** What is actually so in the fiction. */
  reality: prose,
  /** What the fictional public is being told. */
  publicAccount: prose,
  /** What governments may know, and how they came to know it. */
  nationalKnowledge: prose,
  /** What has happened or is in train and nobody has been told. */
  undisclosed: prose,
  threads: z
    .array(
      z.strictObject({
        title,
        premise: prose,
        branches: z
          .array(z.strictObject({ title, when: prose, then: prose, eventIds: z.array(id).max(20).default([]) }))
          .max(20)
          .default([]),
      }),
    )
    .max(40)
    .default([]),
});
export type Narrative = z.output<typeof Narrative>;

export const emptyConfig = (): ScenarioConfig => ScenarioConfig.parse({});
export const emptyNarrative = (): Narrative => Narrative.parse({});

export const ASSET_MIMES = ["application/pdf", "image/png", "image/jpeg"] as const;
/** All of one scenario's files together, so that its package can always be imported again. */
export const MAX_SCENARIO_ASSETS_BYTES = 40 * 1024 * 1024;
export const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
export const PACKAGE_FORMAT = "secretariat.scenario";

const code = z.string().min(1).max(20);
/**
 * A portable scenario. Delegations are named by their roster code. It holds no
 * account, access code, session, submission or anything from a running crisis.
 */
export const ScenarioPackage = z.strictObject({
  format: z.literal(PACKAGE_FORMAT),
  version: z.literal(1),
  title,
  description: z.string().max(20_000).default(""),
  config: ScenarioConfig,
  narrative: Narrative,
  delegations: z.array(z.strictObject({ code, name: z.string().max(200) })).max(400),
  items: z
    .array(z.strictObject({ id, kind: z.enum(KINDS), delegation: code.nullable(), data: z.record(z.string(), z.unknown()), disclosure: z.array(z.record(z.string(), z.unknown())).max(20) }))
    .max(5000),
  assets: z.array(z.strictObject({ id, name: title, mime: z.enum(ASSET_MIMES), size: z.number().int().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/), base64: z.string() })).max(200),
});
export type ScenarioPackage = z.output<typeof ScenarioPackage>;

const revision = z.number().int().min(1);
const target = { scenarioId: z.uuid(), expectedRevision: revision };
const delegationId = z.number().int().positive();
const instanceId = z.number().int().positive();

export const ScenarioCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("scenario.create"), title, description: z.string().max(20_000).default("") }),
  z.strictObject({ type: z.literal("scenario.duplicate"), scenarioId: z.uuid(), title }),
  z.strictObject({ type: z.literal("scenario.update"), ...target, title, description: z.string().max(20_000), config: ScenarioConfig }),
  z.strictObject({ type: z.literal("narrative.save"), ...target, narrative: Narrative }),
  z.strictObject({
    type: z.literal("item.save"),
    ...target,
    item: z.strictObject({ id: id.optional(), kind: z.enum(KINDS), delegationId: delegationId.nullish(), data: z.unknown(), disclosure: z.unknown().optional() }),
  }),
  z.strictObject({ type: z.literal("item.remove"), ...target, itemId: id }),
  z.strictObject({ type: z.literal("national.import"), ...target, delegationId, package: z.unknown() }),
  z.strictObject({ type: z.literal("asset.remove"), ...target, assetId: id }),
  z.strictObject({ type: z.literal("package.import"), package: z.unknown(), delegationMap: z.record(z.string(), z.string()).default({}) }),
  z.strictObject({ type: z.literal("rehearsal.open"), scenarioId: z.uuid(), simulationStart: z.number().int(), rate: z.number().min(0.1).max(1000).default(60) }),
  /** Concludes the rehearsal and opens another: from its own snapshot, or from the scenario as it now is. */
  z.strictObject({ type: z.literal("rehearsal.reset"), instanceId, from: z.enum(["snapshot", "scenario"]) }),
  z.strictObject({ type: z.literal("rehearsal.close"), instanceId }),
  z.strictObject({ type: z.literal("rehearsal.access"), instanceId, delegationId }),
  z.strictObject({ type: z.literal("rehearsal.leave") }),
]);
export type ScenarioCommand = z.output<typeof ScenarioCommand>;

export type Issue = { area: "items" | "hierarchy" | "references" | "assets" | "confidentiality" | "schedule" | "coverage"; message: string; itemId?: string };
export type Validation = { errors: Issue[]; warnings: Issue[] };

export type TimelineEntry = { id: string; title: string; trigger: "manual" | "conference_time" | "simulation_time" | "conditional"; at: number | null; condition: string; enabled: boolean; releases: string[] };
const ORDER = { simulation_time: 0, conference_time: 1, conditional: 2, manual: 3 } as const;
/** Simulation-timed first, then conference-timed, each in time order; then what waits on a condition or a chair. */
export const byTimeline = (a: TimelineEntry, b: TimelineEntry) => ORDER[a.trigger] - ORDER[b.trigger] || (a.at ?? 0) - (b.at ?? 0) || a.title.localeCompare(b.title);
