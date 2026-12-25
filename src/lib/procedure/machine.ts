/** The explicit procedural state machine. A move not listed here is refused. */
import type { Stage } from "./types";

export const TRANSITIONS: Record<Stage, readonly Stage[]> = {
  not_opened: [],
  opening: ["roll_call"],
  roll_call: ["opening_speeches", "floor", "lobbying", "formal_debate", "amendments", "voting"],
  opening_speeches: ["floor", "lobbying", "roll_call"],
  floor: ["opening_speeches", "lobbying", "formal_debate", "roll_call"],
  lobbying: ["floor", "formal_debate", "roll_call"],
  formal_debate: ["amendments", "voting", "lobbying", "floor", "roll_call"],
  amendments: ["formal_debate", "voting", "roll_call"],
  voting: ["formal_debate", "floor", "roll_call"],
  // Consultations are entered by a carried motion and left by closing them.
  moderated: [],
  unmoderated: [],
  round_robin: [],
};

export const CONSULTATIONS: readonly Stage[] = ["moderated", "unmoderated", "round_robin"];

export const canMove = (from: Stage, to: Stage) => TRANSITIONS[from].includes(to);

/** Leaving the roll call returns to where the agenda stood, or else follows the usual order. */
export function movesFrom(stage: Stage, resumeStage: Stage | null): Stage[] {
  const moves = [...TRANSITIONS[stage]];
  if (stage !== "roll_call") return moves;
  if (resumeStage) return [resumeStage, ...moves.filter((s) => s !== resumeStage)];
  return moves;
}
