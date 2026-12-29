/**
 * A resolution summary put together by rule: one line for each operative clause,
 * its force read from the clause's own words. A model's paraphrase of a clause is
 * used only where it can be traced to that clause; otherwise the clause is quoted.
 */
import { markerChanges, normalise } from "../legislation/analysis";
import type { Item } from "./segment";

const unlabelled = (text: string) => text.replace(/^\(?[\p{L}\p{N}]{1,5}[.)]\s+/u, "");
/** A clause is one sentence by convention. Anything after it is pointed out, not summarised. */
const BREAK = /(?<=[\p{Ll}\p{N})]{3}[.!?;])\s+(?=[\p{Lu}<])/u;

export type Clause = { ref: string; opening: string; further: boolean };

/** Each operative clause with the first sentence of it and of each subclause. */
export function operativeClauses(blocks: Item[][]): Clause[] {
  return blocks
    .filter((b) => b[0]!.ref.startsWith("O"))
    .map((block) => {
      const parts = block.map((i) => unlabelled(i.text).split(BREAK));
      return { ref: block[0]!.ref, opening: parts.map((p) => p[0]!.trim()).join(" "), further: parts.some((p) => p.length > 1) };
    });
}

export type Force = "requires" | "permits" | "recommends" | "declares" | "states";
export function forceOf(text: string): Force {
  if (/\b(?:shall|must)\b/i.test(text)) return "requires";
  if (/\bmay\b|^(?:authori[sz]es|permits|allows)\b/i.test(text)) return "permits";
  if (/^(?:\w+ly\s+)?(?:decides|demands|requires|directs)\b/i.test(text)) return "requires";
  if (/\bshould\b|^(?:\w+ly\s+)?(?:urges|recommends|encourages|invites|requests|calls|suggests)\b/i.test(text)) return "recommends";
  if (/^(?:\w+ly\s+)?(?:affirms|reaffirms|notes|recalls|recogni[sz]es|welcomes|expresses|declares|emphasi[sz]es|stresses)\b/i.test(text)) return "declares";
  return "states";
}

/** Words compared by their first letters, so that "inspections" answers "inspect". */
const stems = (text: string) => new Set((normalise(text).match(/\p{L}{4,}|\p{N}+/gu) ?? []).map((w) => w.slice(0, 5)));
const SOFT = /\b(?:may|might|voluntar\w*|optional\w*|encourag\w*|recommend\w*|urg(?:es|ed|ing)|invit\w*|could|should)\b/i;
const HARD = /\b(?:shall|must|requir\w*|oblig\w*|mandat\w*|compuls\w*)\b/i;
const negated = (text: string) => markerChanges("", text).some((c) => c.kind === "negation" || c.kind === "exception");

/** Whether a paraphrase says no more than the clause does, as far as words can show. */
export function supports(source: string, gist: string): boolean {
  const said = [...stems(gist)];
  if (!said.length) return false;
  const from = stems(source);
  const force = forceOf(source);
  return (
    said.filter((w) => from.has(w)).length / said.length >= 0.6 &&
    said.filter((w) => /^\d/.test(w)).every((w) => from.has(w)) &&
    negated(source) === negated(gist) &&
    !(force === "requires" && SOFT.test(gist) && !SOFT.test(source)) &&
    !(force !== "requires" && HARD.test(gist) && !HARD.test(source))
  );
}

const CLIP = 30;
const clip = (text: string) => {
  const words = text.split(/\s+/);
  return words.length > CLIP ? `${words.slice(0, CLIP).join(" ")} …` : text;
};

export function composeSummary(clauses: Clause[], gists: { ref: string; text: string }[]) {
  let quoted = 0;
  const lines = clauses.map(({ ref, opening }) => {
    const gist = gists.find((g) => g.ref === ref)?.text.trim();
    const used = gist && supports(opening, gist) ? gist : null;
    if (!used) quoted++;
    const text = (used ?? `“${clip(opening)}”`).replace(/[.;,:]+(”?)$/, "$1");
    return `${ref}, ${forceOf(opening)}: ${text}.`;
  });
  const further = clauses.filter((c) => c.further).map((c) => c.ref);
  const notes = [
    ...(gists.length && quoted ? [`${quoted} ${quoted === 1 ? "clause is" : "clauses are"} quoted because no paraphrase could be traced to the text.`] : []),
    ...(!gists.length && clauses.length ? ["Each clause is given by its opening words, not paraphrased."] : []),
    ...(further.length ? [`${further.join(", ")}: there is text after the first sentence that is not summarised. Read it.`] : []),
  ];
  return { summary: lines.join("\n") || "There are no operative clauses.", notes };
}
