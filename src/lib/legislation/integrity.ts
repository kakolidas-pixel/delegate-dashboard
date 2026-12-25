/**
 * The resolution integrity rule (specification §16). The denominator is the
 * number of operative clauses in the registered resolution; subclauses belong to
 * the clause that holds them.
 *
 * Whether a clause restored to its first wording still counts is undecided. No
 * policy is assumed here: both readings are computed, and where they disagree
 * about the threshold the state says so.
 */
import { wholeText } from "../amendment";
import { oneThird } from "../majority";
import type { Resolution } from "../resolution/types";

export type Classification = "technical" | "substantive";
/** What an adopted amendment contributes to the count. */
export type Adopted = { affectedClauseId: string | null; classification: Classification };

export type IntegrityState = "clear" | "reached" | "policy_needed";
export type Integrity = {
  operative: number;
  threshold: number;
  /** Original operative clauses substantively changed, in the order of the registered text. */
  affected: string[];
  /** Those of them that now read exactly as registered. */
  restored: string[];
  state: IntegrityState;
};

export function assessIntegrity(baseline: Resolution, current: Resolution, adopted: Adopted[]): Integrity {
  const operative = baseline.operative.length;
  const threshold = oneThird(operative);
  const hit = new Set(adopted.flatMap((a) => (a.classification === "substantive" && a.affectedClauseId ? [a.affectedClauseId] : [])));
  const original = baseline.operative.filter((c) => hit.has(c.id));
  const now = new Map(current.operative.map((c) => [c.id, wholeText(c)]));
  const restored = original.filter((c) => now.get(c.id) === wholeText(c)).map((c) => c.id);
  const reached = (n: number) => threshold > 0 && n >= threshold;
  const state: IntegrityState = !reached(original.length) ? "clear" : reached(original.length - restored.length) ? "reached" : "policy_needed";
  return { operative, threshold, affected: original.map((c) => c.id), restored, state };
}

export function integrityLine(i: Pick<Integrity, "affected" | "operative" | "threshold">): string {
  return `${i.affected.length} of ${i.operative} original operative clauses substantively changed. The threshold is ${i.threshold}.`;
}
