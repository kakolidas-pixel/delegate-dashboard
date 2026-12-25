/**
 * What the Board's screens and the server share about local AI assistance.
 * Board-only: nothing here may reach the delegate portal or the wall.
 */
import { z } from "zod";

export const AI_FEATURES = {
  structure: "Reading ambiguous lines in a draft",
  equivalence: "Proposals that may be equivalent",
  conflict: "Explaining conflicts between proposals",
  materiality: "Technical or substantive",
  retrieval: "Finding related proposals by meaning",
  crisis_summary: "Crisis: summarising a file of submissions",
  crisis_grouping: "Crisis: suggesting which submissions belong together",
  crisis_contradiction: "Crisis: pointing out contradictions",
  crisis_continuity: "Crisis: checking against the story so far",
  crisis_response: "Crisis: drafting a simulated reply to a communiqué",
  crisis_consequences: "Crisis: suggesting high-level consequences",
} as const;
export type AiFeature = keyof typeof AI_FEATURES;
export const AI_FEATURE_KEYS = Object.keys(AI_FEATURES) as [AiFeature, ...AiFeature[]];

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

export const JOB_STATUS = { pending: "Waiting", running: "Running", completed: "Done", failed: "Failed", cancelled: "Cancelled" } as const;
export type JobStatus = keyof typeof JOB_STATUS;

/** Ollama on this machine, or the near end of an SSH tunnel to the laptop. */
export const DEFAULT_ENDPOINT = "http://127.0.0.1:11434";

const model = z
  .string()
  .trim()
  .min(1, "Name a model.")
  .max(100)
  .regex(/^[A-Za-z0-9._\-/:]+$/, "A model name has letters, digits and . _ - / : only.");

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

export const AiSettings = z.object({
  endpoint: Endpoint,
  languageModel: model,
  embeddingModel: model,
  features: z.object({
    structure: z.boolean(),
    equivalence: z.boolean(),
    conflict: z.boolean(),
    materiality: z.boolean(),
    retrieval: z.boolean().default(false),
    crisis_summary: z.boolean().default(false),
    crisis_grouping: z.boolean().default(false),
    crisis_contradiction: z.boolean().default(false),
    crisis_continuity: z.boolean().default(false),
    crisis_response: z.boolean().default(false),
    crisis_consequences: z.boolean().default(false),
  }),
  /** The emergency stop. Nothing is sent while it is set. */
  suspended: z.boolean(),
  contextTokens: z.number().int().min(2048).max(8192),
  timeoutSeconds: z.number().int().min(10).max(600),
});
export type AiSettings = z.output<typeof AiSettings>;

export const defaultSettings = (endpoint = DEFAULT_ENDPOINT): AiSettings => ({
  endpoint,
  languageModel: "qwen3:4b",
  embeddingModel: "nomic-embed-text",
  features: {
    structure: false,
    equivalence: false,
    conflict: false,
    materiality: false,
    retrieval: false,
    crisis_summary: false,
    crisis_grouping: false,
    crisis_contradiction: false,
    crisis_continuity: false,
    crisis_response: false,
    crisis_consequences: false,
  },
  suspended: false,
  contextTokens: 4096,
  timeoutSeconds: 120,
});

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
