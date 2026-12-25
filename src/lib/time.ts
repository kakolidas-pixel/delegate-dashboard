/** Pure drawing rules for the time field. The server will own the time itself. */
export type TimePhase = "open" | "paused" | "final" | "over";

export function formatClock(seconds: number): string {
  const whole = Math.abs(Math.ceil(seconds));
  return `${seconds <= -1 ? "+" : ""}${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function timeState(left: number, total: number, paused = false): { phase: TimePhase; lit: number } {
  const final = left <= 15 && total > 15;
  const phase: TimePhase = left <= 0 ? "over" : paused ? "paused" : final ? "final" : "open";
  // In the last fifteen seconds the field refills and drains once more.
  const share = total <= 0 ? 0 : final && !paused ? left / 15 : left / total;
  return { phase, lit: Math.min(1, Math.max(0, share)) };
}
