/**
 * What the Board's screens and the server share about local AI assistance.
 * Board-only: nothing here may reach the delegate portal or the wall.
 */
import { z } from "zod";

/**
 * Every question the model may be asked, and how each is routed by default.
 * `routine` goes to the smaller model and `complex` to the larger one. The
 * Board can change either choice, or a task's output limit, in Settings.
 * Anything a rule can decide (numbering, mandatory fields, thresholds, exact
 * differences, permissions, crisis state) is not here and never reaches a model.
 */
export type Tier = "routine" | "complex";
export const TASKS = {
  structure: { label: "Reading ambiguous lines in a draft", tier: "routine", maxTokens: 800 },
  doc_summary: { label: "Resolution: summary, category and named entities", tier: "routine", maxTokens: 500 },
  doc_checks: { label: "Resolution: missing information, clarity and formatting", tier: "routine", maxTokens: 700 },
  doc_contradictions: { label: "Resolution: internal contradictions and conflicting clauses", tier: "complex", maxTokens: 800 },
  doc_redundancy: { label: "Resolution: semantic redundancy", tier: "complex", maxTokens: 700 },
  doc_ambiguity: { label: "Resolution: deeper ambiguity and coherence", tier: "complex", maxTokens: 800 },
  doc_crossref: { label: "Resolution: consistency with another document", tier: "complex", maxTokens: 800 },
  amendment_summary: { label: "Amendment: summary", tier: "routine", maxTokens: 250 },
  amendment_implications: { label: "Amendment: substantive implications", tier: "complex", maxTokens: 600 },
  amendment_consistency: { label: "Amendment: consistency with related clauses", tier: "complex", maxTokens: 600 },
  equivalence: { label: "Proposals that may be equivalent", tier: "complex", maxTokens: 500 },
  conflict: { label: "Explaining conflicts between proposals", tier: "complex", maxTokens: 600 },
  materiality: { label: "Technical or substantive", tier: "complex", maxTokens: 400 },
  retrieval: { label: "Finding related proposals by meaning", tier: "routine", maxTokens: 0 },
  crisis_summary: { label: "Crisis: summarising a file of submissions", tier: "routine", maxTokens: 700 },
  crisis_extraction: { label: "Crisis: actors, resources, timing and what is unspecified", tier: "routine", maxTokens: 700 },
  crisis_grouping: { label: "Crisis: suggesting which submissions belong together", tier: "routine", maxTokens: 700 },
  crisis_contradiction: { label: "Crisis: pointing out contradictions", tier: "complex", maxTokens: 900 },
  crisis_continuity: { label: "Crisis: checking against the story so far", tier: "complex", maxTokens: 900 },
} as const satisfies Record<string, { label: string; tier: Tier; maxTokens: number }>;
export type AiFeature = keyof typeof TASKS;
export const AI_FEATURE_KEYS = Object.keys(TASKS) as [AiFeature, ...AiFeature[]];
export const AI_FEATURES = Object.fromEntries(AI_FEATURE_KEYS.map((k) => [k, TASKS[k].label])) as Record<AiFeature, string>;
/** A row written by an earlier version may name a task that no longer exists. */
export const featureLabel = (kind: string) => (kind in TASKS ? AI_FEATURES[kind as AiFeature] : "A question no longer asked");

/** Queued without anyone asking, once its feature is on and automatic analysis is not switched off. */
export const AUTOMATIC: readonly AiFeature[] = ["doc_summary", "doc_checks", "amendment_summary", "amendment_implications", "amendment_consistency"];

/** Lower is sooner. */
export const PRIORITY = { live_amendment: 1, requested: 2, routine: 3, background: 4 } as const;

export const READINGS = {
  preambulatory: "a preambulatory clause",
  operative: "an operative clause",
  subclause: "a subclause",
  continuation: "the rest of the clause before it",
  heading: "a heading",
  metadata: "front matter",
  furniture: "a header, footer or page mark",
  unsure: "unsure",
} as const;
export type Reading = keyof typeof READINGS;

/** A waiting or running request: how many are in front, and the time to its answer if it can be judged. */
export type Wait = { ahead: number; running: boolean; ms: number | null };
export function waitText({ ahead, running, ms }: Wait) {
  const time = ms === null ? "no time estimate yet" : ms < 60_000 ? "under a minute" : `about ${Math.round(ms / 60_000)} ${Math.round(ms / 60_000) === 1 ? "minute" : "minutes"}`;
  if (running) return ms === null ? "being read now, no time estimate yet" : `being read now, ${time} left`;
  return `${ahead ? `${ahead} ahead of it` : "next in line"}, ${time}`;
}

export const JOB_STATUS = { pending: "Waiting", running: "Running", completed: "Done", failed: "Failed", cancelled: "Cancelled" } as const;
export type JobStatus = keyof typeof JOB_STATUS;

/** Ollama on this machine. No other address is used. */
export const DEFAULT_ENDPOINT = "http://127.0.0.1:11434";

const model = z
  .string()
  .trim()
  .min(1, "Name a model.")
  .max(100)
  .regex(/^[A-Za-z0-9._\-/:]+$/, "A model name has letters, digits and . _ - / : only.")
  // Ollama passes these on to its hosted service, which would send committee text off the machine.
  .refine((name) => !/[:-]cloud$/i.test(name), "Cloud models are not allowed. Name one installed on this machine.");

/** An origin only. Whether its address is private is checked on the server each time it is used. */
export const Endpoint = z
  .string()
  .trim()
  .max(200)
  .transform((value, ctx) => {
    try {
      const url = new URL(value);
      if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash)
        return url.origin;
    } catch {
      // Reported below.
    }
    ctx.addIssue({ code: "custom", message: "Give an address such as http://127.0.0.1:11434, with no path or password." });
    return z.NEVER;
  });

const features = Object.fromEntries(AI_FEATURE_KEYS.map((k) => [k, z.boolean().default(false)])) as Record<AiFeature, z.ZodDefault<z.ZodBoolean>>;

/** A task's departure from the defaults above. */
export const Route = z.object({ tier: z.enum(["routine", "complex"]).optional(), maxTokens: z.number().int().min(64).max(2000).optional() });
export type Route = z.output<typeof Route>;

export const AiSettings = z.object({
  endpoint: Endpoint,
  routineModel: model,
  complexModel: model,
  embeddingModel: model,
  features: z.object(features),
  /** Routine summaries, extraction and amendment analysis are queued without being asked for. */
  automatic: z.boolean(),
  /** A routine check that finds ambiguity, or is unsure, queues the deeper question for the complex model. */
  escalate: z.boolean().default(false),
  routes: z.partialRecord(z.enum(AI_FEATURE_KEYS), Route),
  /** The emergency stop. Nothing is sent while it is set. */
  suspended: z.boolean(),
  contextTokens: z.number().int().min(2048).max(8192),
  temperature: z.number().min(0).max(1),
  threads: z.number().int().min(1).max(32),
  keepAliveMinutes: z.number().int().min(0).max(1440),
  /** Limits for one request to the model, not for a whole segmented document. */
  timeoutSeconds: z.number().int().min(10).max(1800),
  complexTimeoutSeconds: z.number().int().min(10).max(1800),
});
export type AiSettings = z.output<typeof AiSettings>;

export const defaultSettings = (endpoint = DEFAULT_ENDPOINT): AiSettings => ({
  endpoint,
  routineModel: "qwen3:1.7b",
  complexModel: "qwen3:4b",
  embeddingModel: "nomic-embed-text",
  features: Object.fromEntries(AI_FEATURE_KEYS.map((k) => [k, false])) as Record<AiFeature, boolean>,
  automatic: true,
  escalate: false,
  routes: {},
  suspended: false,
  contextTokens: 4096,
  temperature: 0.1,
  threads: 4,
  keepAliveMinutes: 30,
  timeoutSeconds: 300,
  complexTimeoutSeconds: 900,
});

/** The one place a task becomes a model and its limits. */
export function routeOf(settings: AiSettings, kind: AiFeature) {
  const tier: Tier = settings.routes[kind]?.tier ?? TASKS[kind].tier;
  return {
    tier,
    model: kind === "retrieval" ? settings.embeddingModel : tier === "routine" ? settings.routineModel : settings.complexModel,
    maxTokens: settings.routes[kind]?.maxTokens ?? TASKS[kind].maxTokens,
    timeoutSeconds: tier === "routine" ? settings.timeoutSeconds : settings.complexTimeoutSeconds,
  };
}

export type Health = {
  state: "unknown" | "reachable" | "unreachable";
  checkedAt: number | null;
  lastSuccessAt: number | null;
  latencyMs: number | null;
  version: string | null;
  models: string[];
  lastError: string | null;
  failures: number;
};
