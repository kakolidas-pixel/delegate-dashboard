/**
 * What the application needs from a model server. A provider can read text and
 * answer; it is given no tools and no handle on the database or the record.
 */
import type { z } from "zod";

export type AiErrorKind =
  /** Ollama could not be reached, or the connection dropped. Worth waiting for. */
  | "unreachable"
  | "timeout"
  | "cancelled"
  /** An answer that is not the shape asked for. */
  | "malformed"
  | "model_missing"
  /** The configured address is not this machine. */
  | "endpoint"
  | "too_long"
  | "provider";

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export type ModelInfo = { name: string; sizeBytes: number | null };

export type AnalysisRequest<T> = {
  model: string;
  system: string;
  user: string;
  /** What the reply is checked against. */
  schema: z.ZodType<T>;
  /** What the model is held to while writing, where that is narrower than the check. */
  format?: z.ZodType<unknown>;
  contextTokens: number;
  maxTokens: number;
  temperature: number;
  threads: number;
  keepAliveMinutes: number;
  signal?: AbortSignal;
};

export interface AiProvider {
  /** Never throws: the answer is the diagnosis. */
  testConnection(signal?: AbortSignal): Promise<{ ok: true; version: string; latencyMs: number } | { ok: false; error: AiError }>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
  /** A reply already validated against the schema, or an AiError. Extended reasoning is off. */
  analyse<T>(request: AnalysisRequest<T>): Promise<T>;
  embed(request: { model: string; texts: string[]; signal?: AbortSignal }): Promise<number[][]>;
}
