/**
 * Deterministic comparison of amendments. Pure and explained: every finding says
 * what it rests on. Nothing here merges, rewrites, rejects or adopts.
 */
import { diffWordsWithSpace } from "diff";
import type { Resolution } from "../resolution/types";
import { walk } from "../resolution/tree";
import { findIn, type Change } from "./apply";

export type Proposal = Change & { id: number; number: number };

/** Case, spacing, quote and dash forms, and a closing mark do not make two wordings different. */
export const normalise = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;,:]+$/, "")
    .toLowerCase();

export type Segment = { text: string; kind: "same" | "added" | "removed" };
export const wordDiff = (from: string, to: string): Segment[] =>
  diffWordsWithSpace(from, to).map((p) => ({ text: p.value, kind: p.added ? "added" : p.removed ? "removed" : "same" }));

// ---- Words that change legal force ----

export const MARKERS = {
  negation: ["not", "no", "never", "neither", "nor", "none", "without", "cannot", "prohibit", "prohibits", "prohibited", "prohibiting", "ban", "bans", "banned", "refrain", "refrains"],
  obligation: ["shall", "must", "decides", "demands", "requires", "required", "obliges", "obliged", "mandates", "mandatory", "binding"],
  discretion: ["may", "might", "should", "could", "can", "permitted", "allowed", "authorized", "authorised", "invites", "encourages", "recommends", "urges", "requests", "suggests", "consider", "considers", "voluntary", "calls upon", "as appropriate", "where appropriate", "if appropriate"],
  scope: ["all", "any", "each", "every", "some", "certain", "only", "solely", "exclusively", "including", "such as", "in particular", "inter alia", "limited to", "entire", "universal"],
  exception: ["except", "excepting", "unless", "excluding", "exempt", "exempts", "other than", "notwithstanding", "save for", "save where", "without prejudice"],
  condition: ["if", "when", "where", "provided that", "provided", "subject to", "conditional", "pending", "until", "within", "before", "after", "as long as", "so long as", "during", "while", "consistent with", "in accordance with", "whenever"],
} as const;
export type MarkerKind = keyof typeof MARKERS;
export const MARKER_LABELS: Record<MarkerKind, string> = {
  negation: "Negation",
  obligation: "Obligation",
  discretion: "Discretion",
  scope: "Scope",
  exception: "Exception",
  condition: "Condition",
};

/** Every marker in the text, counted. Longer phrases are taken first, so "provided that" is not also "provided". */
function markersIn(text: string): Map<string, number> {
  let rest = ` ${normalise(text).replace(/n't\b/g, " not").replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const out = new Map<string, number>();
  const all = (Object.entries(MARKERS) as [MarkerKind, readonly string[]][]).flatMap(([kind, words]) => words.map((w) => ({ kind, w })));
  for (const { kind, w } of all.sort((a, b) => b.w.length - a.w.length)) {
    const needle = ` ${w} `;
    let at = rest.indexOf(needle);
    while (at >= 0) {
      out.set(`${kind}|${w}`, (out.get(`${kind}|${w}`) ?? 0) + 1);
      rest = `${rest.slice(0, at)} _ ${rest.slice(at + needle.length)}`;
      at = rest.indexOf(needle);
    }
  }
  return out;
}

export type MarkerChange = { kind: MarkerKind; added: string[]; removed: string[] };
/** Which of those words one wording has that the other lacks. A signal to read closely, not a verdict. */
export function markerChanges(from: string, to: string): MarkerChange[] {
  const [a, b] = [markersIn(from), markersIn(to)];
  const out = new Map<MarkerKind, MarkerChange>();
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const delta = (b.get(key) ?? 0) - (a.get(key) ?? 0);
    if (!delta) continue;
    const [kind, word] = key.split("|") as [MarkerKind, string];
    const entry = out.get(kind) ?? { kind, added: [], removed: [] };
    (delta > 0 ? entry.added : entry.removed).push(word);
    out.set(kind, entry);
  }
  return (Object.keys(MARKERS) as MarkerKind[]).flatMap((k) => out.get(k) ?? []);
}

export const describeMarkers = (changes: MarkerChange[]) =>
  changes
    .map((c) => `${MARKER_LABELS[c.kind]}: ${[c.added.length && `adds “${c.added.join("”, “")}”`, c.removed.length && `drops “${c.removed.join("”, “")}”`].filter(Boolean).join(", ")}`)
    .join(". ");

/** What the amendment itself changes: the words it takes against the words it leaves. */
export function changeMarkers(p: Pick<Change, "operation" | "originalText" | "proposedText" | "position">): MarkerChange[] {
  if (p.operation === "insert") return markerChanges("", p.proposedText);
  return markerChanges(p.originalText, p.operation === "delete" ? "" : p.proposedText);
}

// ---- How two proposals bear on one another ----

export type FindingType = "identical" | "conflict" | "overlap" | "dependency" | "shared_target" | "related";
export const FINDING_LABELS: Record<FindingType, string> = {
  identical: "Identical",
  conflict: "Cannot both stand as written",
  overlap: "Overlapping words",
  dependency: "One depends on the other",
  shared_target: "Same clause",
  related: "Worth comparing",
};
export type Finding = {
  type: FindingType;
  a: number;
  b: number;
  basis: string;
  /** Adopting `by` would leave nothing for `falls` to act on. */
  moot?: { by: number; falls: number };
};

export const identical = (a: Proposal, b: Proposal) =>
  a.operation === b.operation && a.targetId === b.targetId && a.position === b.position && a.rangeStart === b.rangeStart && a.rangeEnd === b.rangeEnd &&
  a.originalText === b.originalText && normalise(a.proposedText) === normalise(b.proposedText);

const destructive = (p: Proposal) => p.operation !== "insert";
const wholeClause = (p: Proposal) => destructive(p) && p.rangeStart === null;

/** Whether applying `a` removes what `b` points at. */
function removes(content: Resolution, a: Proposal, b: Proposal): boolean {
  if (!wholeClause(a)) return false;
  const target = findIn(content, a.targetId);
  if (!target) return false;
  const under = walk({ ...content, preamble: [], operative: target.clause.children }).some((c) => c.clause.id === b.targetId);
  // A replacement drops the subclauses but keeps the clause itself.
  return under || (a.operation === "delete" && a.targetId === b.targetId);
}

function compare(content: Resolution, a: Proposal, b: Proposal): Omit<Finding, "a" | "b"> | null {
  if (identical(a, b)) return { type: "identical", basis: "Same operation, same place and the same wording once spacing, case and the closing mark are set aside." };
  for (const [x, y] of [[a, b], [b, a]] as const) {
    if (removes(content, x, y)) {
      const conflicting = wholeClause(y) && y.targetId === x.targetId;
      if (!conflicting)
        return { type: "dependency", basis: `Amendment ${y.number} acts on wording that amendment ${x.number} would remove.`, moot: { by: x.id, falls: y.id } };
    }
  }
  if (a.targetId !== b.targetId) {
    const holds = (x: Proposal, y: Proposal) => {
      const f = findIn(content, x.targetId);
      return !!f && walk({ ...content, preamble: [], operative: f.clause.children }).some((c) => c.clause.id === y.targetId);
    };
    if (holds(a, b) || holds(b, a)) return { type: "related", basis: "One acts on a clause and the other on a subclause of it." };
    if (a.position && b.position) return { type: "related", basis: "Both add a new clause. Deterministic checks cannot tell whether they cover the same ground." };
    return null;
  }
  if (a.position || b.position) {
    if (a.position && b.position && a.position === b.position) return { type: "related", basis: "Both add a new clause at the same place." };
    return { type: "shared_target", basis: "Both refer to this clause; one of them adds a new clause beside or within it." };
  }
  if (wholeClause(a) || wholeClause(b)) {
    const whole = wholeClause(a) ? a : b;
    const other = whole === a ? b : a;
    return {
      type: "conflict",
      basis: `Amendment ${whole.number} ${whole.operation === "delete" ? "deletes" : "replaces"} the whole clause that amendment ${other.number} also changes.`,
    };
  }
  const [s1, e1, s2, e2] = [a.rangeStart!, a.rangeEnd!, b.rangeStart!, b.rangeEnd!];
  if (a.operation === "insert" && b.operation === "insert")
    return e1 === e2
      ? { type: "overlap", basis: "Both insert words at the same point. The order of adoption would decide how they read." }
      : { type: "shared_target", basis: "Both insert words in this clause, at different points." };
  const insertion = a.operation === "insert" ? a : b.operation === "insert" ? b : null;
  if (insertion) {
    const other = insertion === a ? b : a;
    const at = insertion.rangeEnd!;
    return at > other.rangeStart! && at < other.rangeEnd!
      ? { type: "conflict", basis: `Amendment ${insertion.number} inserts words inside the words amendment ${other.number} would ${other.operation}.` }
      : { type: "shared_target", basis: "Both act on this clause, on different words." };
  }
  if (s1 < e2 && s2 < e1)
    return { type: "conflict", basis: `Both change some of the same words, in different ways (${a.operation} and ${b.operation}).` };
  return { type: "shared_target", basis: "Both act on this clause, on different words." };
}

/** Every pair that bears on one another. Cheap enough to run on the whole list; no model is involved. */
export function analyse(content: Resolution, proposals: Proposal[]): Finding[] {
  const out: Finding[] = [];
  for (const [i, a] of proposals.entries())
    for (const b of proposals.slice(i + 1)) {
      const found = compare(content, a, b);
      if (found) out.push({ a: a.id, b: b.id, ...found });
    }
  return out;
}

// ---- A suggested order ----

const reach = (p: Proposal) => (p.position ? 4 : p.operation === "insert" ? 3 : p.rangeStart === null ? (p.operation === "delete" ? 0 : 1) : 2);
const REACH_LABELS = ["deletes a whole clause", "replaces a whole clause", "changes some words", "inserts words", "adds a new clause"];

/**
 * Clause by clause in the order of the text, and within a clause the most
 * far-reaching first, so that what it would dispose of is heard after it. A
 * suggestion only: the Board sets the order.
 */
export function suggestOrder(content: Resolution, proposals: Proposal[]): { id: number; reason: string }[] {
  const order = walk(content).map((p) => p.clause.id);
  const top = (p: Proposal) => findIn(content, p.targetId)?.top.id;
  const place = (p: Proposal) => {
    const at = order.indexOf(top(p) ?? "");
    return at < 0 ? order.length : at;
  };
  return [...proposals]
    .sort((a, b) => place(a) - place(b) || reach(a) - reach(b) || a.number - b.number)
    .map((p) => ({ id: p.id, reason: `${findIn(content, p.targetId)?.path ?? "Clause no longer in the text"}: ${REACH_LABELS[reach(p)]}.` }));
}
