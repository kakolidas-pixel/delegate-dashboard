/**
 * The crisis questions' inputs and answer shapes. Records are referred to only
 * by the small numbers we gave them. No answer has a field that drafts a reply
 * or a news item, or names an object, an outcome, a disclosure or a command.
 */
import { z } from "zod";
import type { AiFeature } from "../../lib/ai";
import { AiError } from "./provider";

export const CRISIS_KINDS = ["crisis_summary", "crisis_extraction", "crisis_grouping", "crisis_contradiction", "crisis_continuity"] as const;
export type CrisisKind = (typeof CRISIS_KINDS)[number];
export const isCrisisKind = (kind: AiFeature): kind is CrisisKind => (CRISIS_KINDS as readonly string[]).includes(kind);

/** `cut` says only the opening of the text is here. */
export type Submission = { n: number; type: string; from: string; title: string; text: string; cut: boolean };
export type CrisisInputs = {
  crisis_summary: { submissions: Submission[] };
  crisis_extraction: { submissions: Submission[] };
  crisis_grouping: { submissions: Submission[] };
  crisis_contradiction: { submissions: Submission[] };
  crisis_continuity: { submissions: Submission[]; record: { r: number; title: string; text: string }[] };
};

const line = (max: number) => z.string().max(max);
const n = z.number().int();
const names = z.array(line(120)).max(20);
export const CRISIS_OUTPUTS = {
  crisis_summary: z.strictObject({ summary: line(1500), points: z.array(line(250)).max(8) }),
  crisis_extraction: z.strictObject({ actors: names, places: names, resources: names, timing: names, unspecified: z.array(z.strictObject({ n, missing: line(300) })).max(20) }),
  crisis_grouping: z.strictObject({ groups: z.array(z.strictObject({ members: z.array(n).min(2).max(10), reason: line(400) })).max(10) }),
  crisis_contradiction: z.strictObject({ contradictions: z.array(z.strictObject({ a: n, b: n, explanation: line(500) })).max(10) }),
  crisis_continuity: z.strictObject({ concerns: z.array(z.strictObject({ n, r: n, concern: line(500) })).max(10) }),
};

/** Parses again whatever the provider returned, and refuses an answer about anything not asked. */
export function checkCrisisAnswer<K extends CrisisKind>(kind: K, input: CrisisInputs[K], answer: unknown) {
  const parsed = CRISIS_OUTPUTS[kind].safeParse(answer);
  const wrong = () => new AiError("malformed", "The model's answer was not about what it was asked, or was not in the required form. It was discarded.");
  if (!parsed.success) throw wrong();
  const asked = new Set("submissions" in input ? input.submissions.map((s) => s.n) : []);
  const only = (numbers: number[]) => {
    if (!numbers.every((x) => asked.has(x))) throw wrong();
  };
  const data = parsed.data as z.output<(typeof CRISIS_OUTPUTS)[CrisisKind]>;
  if ("unspecified" in data) only(data.unspecified.map((u) => u.n));
  if ("groups" in data) {
    const members = data.groups.flatMap((g) => g.members);
    only(members);
    if (new Set(members).size !== members.length) throw wrong();
  }
  if ("contradictions" in data)
    for (const c of data.contradictions) {
      only([c.a, c.b]);
      if (c.a === c.b) throw wrong();
    }
  if ("concerns" in data) {
    const records = new Set((input as CrisisInputs["crisis_continuity"]).record.map((x) => x.r));
    only(data.concerns.map((c) => c.n));
    if (!data.concerns.every((c) => records.has(c.r))) throw wrong();
  }
  return parsed.data as z.output<(typeof CRISIS_OUTPUTS)[K]>;
}
