/**
 * A timer is stored as facts, never as a running count: how long it was given, how
 * much was already used, and the server time it was last started. Anyone holding
 * those facts and the server's clock computes the same remaining time, so it
 * survives refreshes, reconnections and server restarts.
 */
export type TimerStatus = "ready" | "running" | "paused" | "ended";

export type Timer = {
  kind: string;
  label: string;
  delegationId: number | null;
  durationMs: number;
  extensionMs: number;
  spentMs: number;
  /** Server epoch milliseconds, set only while running. */
  startedAt: number | null;
  status: TimerStatus;
  entryId: string | null;
};

export function newTimer(kind: string, label: string, seconds: number, delegationId: number | null = null, entryId: string | null = null): Timer {
  return { kind, label, delegationId, entryId, durationMs: seconds * 1000, extensionMs: 0, spentMs: 0, startedAt: null, status: "ready" };
}

/** The facts the arithmetic needs; a Timer has them, and so does a clock sent to a display. */
export type TimerFacts = Pick<Timer, "durationMs" | "extensionMs" | "spentMs" | "startedAt">;
export const totalMs = (t: TimerFacts) => t.durationMs + t.extensionMs;
const running = (t: TimerFacts, now: number) => (t.startedAt === null ? 0 : Math.max(0, now - t.startedAt));
/** Negative once the speaker is over time. */
export const remainingMs = (t: TimerFacts, now: number) => totalMs(t) - t.spentMs - running(t, now);

export function start(t: Timer, now: number) {
  t.startedAt = now;
  t.status = "running";
}

export function stop(t: Timer, now: number, status: "paused" | "ended") {
  t.spentMs += running(t, now);
  t.startedAt = null;
  t.status = status;
}

export function reset(t: Timer) {
  Object.assign(t, { spentMs: 0, extensionMs: 0, startedAt: null, status: "ready" });
}
