/**
 * The queue is the ai_job table, so nothing is lost with a restart. One request
 * is in flight at a time. All of it runs beside the committee's work: no clock,
 * vote or submission waits on anything here.
 */
import { and, asc, eq, inArray, isNull, lte, min, or } from "drizzle-orm";
import { AI_FEATURE_KEYS, type AiFeature, type AiSettings, type Health } from "../../lib/ai";
import type { Db } from "../db/client";
import { aiJob } from "../db/schema";
import { OllamaProvider } from "./ollama";
import { AiError, type AiProvider } from "./provider";
import { readAiSettings } from "./settings";
import { runTask, type Inputs } from "./tasks";

export const MAX_ATTEMPTS = 3;
/** How long a request waits for an absent laptop before it is given up. */
export const MAX_WAIT_MS = 2 * 60 * 60_000;
const BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

export type ProviderFactory = (settings: AiSettings) => AiProvider;
const ollama: ProviderFactory = (settings) => new OllamaProvider(settings.endpoint);

type State = {
  busy: boolean;
  recovered: boolean;
  running: { id: number; controller: AbortController } | null;
  holdUntil: number;
  offline: number;
  timer: ReturnType<typeof setTimeout> | null;
  health: Health;
  probing: boolean;
};
const freshHealth = (): Health => ({ state: "unknown", checkedAt: null, lastSuccessAt: null, latencyMs: null, version: null, models: [], lastError: null, failures: 0 });
const holder = globalThis as unknown as { secretariatAi?: State };
const state = (holder.secretariatAi ??= { busy: false, recovered: false, running: null, holdUntil: 0, offline: 0, timer: null, health: freshHealth(), probing: false });

export const health = () => state.health;
export const heldUntil = () => state.holdUntil;

/** After a change of address, or between tests. */
export function resetConnection() {
  state.holdUntil = 0;
  state.offline = 0;
  state.health = freshHealth();
}

function reachable(patch: Partial<Health> = {}) {
  state.holdUntil = 0;
  state.offline = 0;
  const now = Date.now();
  state.health = { ...state.health, state: "reachable", checkedAt: now, lastSuccessAt: now, lastError: null, failures: 0, ...patch };
}

function trouble(error: AiError, now = Date.now()) {
  state.health = {
    ...state.health,
    state: error.kind === "unreachable" ? "unreachable" : state.health.state,
    checkedAt: now,
    lastError: error.message,
    failures: state.health.failures + 1,
  };
}

/** Version and models. Success ends any wait, so queued work starts again. */
export async function probe(db: Db, make: ProviderFactory = ollama) {
  const provider = make(readAiSettings(db));
  const result = await provider.testConnection();
  if (!result.ok) {
    trouble(result.error);
    return { ok: false as const, error: result.error.message };
  }
  try {
    const models = (await provider.listModels()).map((m) => m.name);
    reachable({ version: result.version, latencyMs: result.latencyMs, models });
    return { ok: true as const, version: result.version, latencyMs: result.latencyMs, models };
  } catch (error) {
    const failure = error instanceof AiError ? error : new AiError("provider", "The models could not be listed.");
    trouble(failure);
    return { ok: false as const, error: failure.message };
  }
}

/** For a screen that is open: refresh an old answer without making the screen wait. */
export function probeIfStale(db: Db, maxAgeMs = 30_000) {
  const settings = readAiSettings(db);
  if (state.probing || settings.suspended || !AI_FEATURE_KEYS.some((k) => settings.features[k])) return;
  if (state.health.checkedAt && Date.now() - state.health.checkedAt < maxAgeMs) return;
  state.probing = true;
  void probe(db)
    .then((r) => {
      if (r.ok) void kickAi(db);
    })
    .finally(() => (state.probing = false));
}

/** A job cut off by a restart is tried again, but not for ever. */
export function recoverJobs(db: Db, now = new Date()) {
  for (const job of db.select().from(aiJob).where(eq(aiJob.status, "running")).all())
    db.update(aiJob)
      .set(job.attempts >= MAX_ATTEMPTS ? { status: "failed", error: "Interrupted too many times.", errorCode: "interrupted", finishedAt: now } : { status: "pending", startedAt: null })
      .where(eq(aiJob.id, job.id))
      .run();
}

function claim(db: Db, now: number) {
  return db.transaction(
    (tx) => {
      const job = tx
        .select()
        .from(aiJob)
        .where(and(eq(aiJob.status, "pending"), or(isNull(aiJob.notBefore), lte(aiJob.notBefore, new Date(now)))))
        .orderBy(asc(aiJob.id))
        .limit(1)
        .get();
      if (!job) return null;
      const claimed = { status: "running" as const, attempts: job.attempts + 1, startedAt: new Date(now), notBefore: null };
      tx.update(aiJob).set(claimed).where(eq(aiJob.id, job.id)).run();
      return { ...job, ...claimed };
    },
    { behavior: "immediate" },
  );
}

/** Writes only if the job is still the one that was claimed: a cancellation in the meantime stands. */
function settle(db: Db, job: { id: number; attempts: number }, values: Partial<typeof aiJob.$inferInsert>) {
  db.update(aiJob)
    .set(values)
    .where(and(eq(aiJob.id, job.id), eq(aiJob.status, "running"), eq(aiJob.attempts, job.attempts)))
    .run();
}

/** Takes one waiting job to its next state. False when there is nothing to do now. */
export async function runNext(db: Db, make: ProviderFactory = ollama, now: () => number = Date.now): Promise<boolean> {
  const settings = readAiSettings(db);
  if (settings.suspended || now() < state.holdUntil) return false;
  const job = claim(db, now());
  if (!job) return false;

  const controller = new AbortController();
  state.running = { id: job.id, controller };
  const started = now();
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(settings.timeoutSeconds * 1000)]);
    const kind = job.kind as AiFeature;
    const result = await runTask(kind, JSON.parse(job.input) as Inputs[typeof kind], make(settings), settings, signal);
    const latencyMs = now() - started;
    reachable({ latencyMs });
    settle(db, job, { status: "completed", result: JSON.stringify(result), latencyMs, finishedAt: new Date(now()), error: null, errorCode: null });
  } catch (caught) {
    const error = caught instanceof AiError ? caught : new AiError("provider", "The request failed unexpectedly.");
    if (!(caught instanceof AiError)) console.error("AI job failed", caught);
    const finished = new Date(now());
    const failed = { status: "failed" as const, error: error.message, errorCode: error.kind, finishedAt: finished };
    const again = { status: "pending" as const, error: error.message, errorCode: error.kind, startedAt: null };
    // Cancelled by the Board (already recorded) or stopped by suspension (goes back, no attempt spent).
    if (error.kind === "cancelled") settle(db, job, { status: "pending", attempts: job.attempts - 1, startedAt: null });
    else {
      trouble(error, now());
      if (error.kind === "unreachable") {
        state.holdUntil = now() + BACKOFF_MS[Math.min(state.offline++, BACKOFF_MS.length - 1)]!;
        if (now() - job.createdAt.getTime() > MAX_WAIT_MS) settle(db, job, failed);
        else settle(db, job, { ...again, attempts: job.attempts - 1 });
      } else if (["model_missing", "endpoint", "too_long"].includes(error.kind) || job.attempts >= MAX_ATTEMPTS) settle(db, job, failed);
      else settle(db, job, { ...again, notBefore: new Date(now() + job.attempts * 2_000) });
    }
  } finally {
    state.running = null;
  }
  return true;
}

/** Stops the request in flight, if it is one of these. */
export function abortRunning(ids?: number[]) {
  if (state.running && (!ids || ids.includes(state.running.id))) state.running.controller.abort();
}

export function cancelJobs(db: Db, ids: number[], now = new Date()) {
  if (!ids.length) return 0;
  const changed = db
    .update(aiJob)
    .set({ status: "cancelled", finishedAt: now })
    .where(and(inArray(aiJob.id, ids), inArray(aiJob.status, ["pending", "running"])))
    .run().changes;
  abortRunning(ids);
  return changed;
}

/** Starts work if there is any and none is running. Safe to call at any time; never awaited by a request. */
export async function kickAi(db: Db, make: ProviderFactory = ollama): Promise<void> {
  if (!state.recovered) {
    state.recovered = true;
    recoverJobs(db);
  }
  if (state.busy) return;
  state.busy = true;
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
  try {
    while (await runNext(db, make));
    // Come back for work that is waiting on a retry or an absent laptop.
    if (!readAiSettings(db).suspended) {
      const waiting = db.select({ at: min(aiJob.notBefore), n: min(aiJob.id) }).from(aiJob).where(eq(aiJob.status, "pending")).get();
      if (waiting?.n != null) {
        const at = Math.max(state.holdUntil, waiting.at?.getTime() ?? 0);
        state.timer = setTimeout(() => void kickAi(db, make), Math.max(250, at - Date.now()));
        state.timer.unref?.();
      }
    }
  } catch (error) {
    console.error("AI queue stopped", error);
  } finally {
    state.busy = false;
  }
}
