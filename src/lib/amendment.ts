/**
 * What a proposed amendment points at, and the wording it would touch. Pure, so
 * the delegate's screen and the server agree; only the server's copy is stored.
 */
import { z } from "zod";
import { CLAUSE_ID, type Clause, type SectionId } from "./resolution/types";

export const OPERATIONS = { insert: "Insert", delete: "Delete", replace: "Replace" } as const;
export type Operation = keyof typeof OPERATIONS;
export const POSITIONS = { before: "Before this clause", after: "After this clause", sub: "As a subclause of it" } as const;
export type Position = keyof typeof POSITIONS;

export const OUTCOMES = { adopted: "Adopted", rejected: "Not adopted", withdrawn: "Withdrawn" } as const;
export type Outcome = keyof typeof OUTCOMES;
export const RELATIONS = {
  identical: "Identical",
  equivalent: "Potentially equivalent",
  conflicting: "Conflicting",
  complementary: "Complementary",
  unrelated: "Unrelated",
} as const;
export type Relation = keyof typeof RELATIONS;

export const PROPOSED_LIMIT = 4000;
export const JUSTIFICATION_LIMIT = 2000;

export const AmendmentSubmission = z.object({
  /** One per proposal as written; a repeat of the same request is not a second proposal. */
  requestKey: z.uuid(),
  documentId: z.number().int().positive(),
  baseVersion: z.number().int().positive(),
  operation: z.enum(["insert", "delete", "replace"]),
  clauseId: z.string().regex(CLAUSE_ID),
  range: z.object({ start: z.number().int().min(0), end: z.number().int().min(1) }).nullable(),
  position: z.enum(["before", "after", "sub"]).nullable(),
  proposedText: z.string().trim().max(PROPOSED_LIMIT, `Proposed wording is limited to ${PROPOSED_LIMIT} characters.`),
  justification: z.string().trim().min(1, "Write your justification.").max(JUSTIFICATION_LIMIT, `A justification is limited to ${JUSTIFICATION_LIMIT} characters.`),
});
export type AmendmentSubmission = z.infer<typeof AmendmentSubmission>;

export type Content = { preamble: PublicClause[]; operative: PublicClause[] };
/** A clause without its places on the original. */
export type PublicClause = { id: string; label: string; text: string; children: PublicClause[] };

export const stripClause = (c: Clause): PublicClause => ({ id: c.id, label: c.label, text: c.text, children: c.children.map(stripClause) });

export function locate(content: Content, clauseId: string): { clause: PublicClause; section: SectionId; path: string } | null {
  for (const section of ["preamble", "operative"] as const) {
    const visit = (list: PublicClause[], prefix: string): { clause: PublicClause; path: string } | null => {
      for (const [index, clause] of list.entries()) {
        const path = `${prefix} ${clause.label || index + 1}`;
        if (clause.id === clauseId) return { clause, path };
        const inner = visit(clause.children, path);
        if (inner) return inner;
      }
      return null;
    };
    const found = visit(content[section], section === "preamble" ? "Preambulatory clause" : "Operative clause");
    if (found) return { ...found, section };
  }
  return null;
}

/** The clause and everything under it, as it reads. */
export const wholeText = (clause: PublicClause, depth = 0): string =>
  [
    `${"    ".repeat(depth)}${depth && clause.label ? `${clause.label} ` : ""}${clause.text}`,
    ...clause.children.map((child) => wholeText(child, depth + 1)),
  ].join("\n");

/** Words and marks, each with its place, so a range can be chosen by touching its two ends. */
export function tokens(text: string): { start: number; end: number; text: string }[] {
  return Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*|[^\s]/gu), (m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] }));
}

export type Target = { originalText: string; targetPath: string };

/** The original wording a proposal refers to, or why the proposal cannot be made. */
export function captureTarget(content: Content, s: Pick<AmendmentSubmission, "operation" | "clauseId" | "range" | "position" | "proposedText">): Target | { error: string } {
  const found = locate(content, s.clauseId);
  if (!found) return { error: "That clause is not in the verified text." };
  const { clause, path } = found;
  if (s.range && (s.range.start >= s.range.end || s.range.end > clause.text.length)) return { error: "Those words are not in the clause." };
  const newClause = s.operation === "insert" && !s.range;
  if (newClause !== !!s.position) return { error: newClause ? "Say where the new clause goes." : "A position applies only to a new clause." };
  if (s.operation === "delete" && s.proposedText) return { error: "A deletion proposes no new wording." };
  if (s.operation !== "delete" && !s.proposedText) return { error: "Write the proposed wording." };
  const originalText = s.range ? clause.text.slice(s.range.start, s.range.end) : wholeText(clause);
  if (!originalText.trim()) return { error: "Choose some words." };
  if (s.operation === "replace" && s.proposedText === originalText.trim()) return { error: "The proposed wording is the same as the original." };
  return { originalText, targetPath: path };
}

/** One line saying what a proposal would do. */
export function describe(a: { operation: Operation; position: Position | null; rangeStart: number | null; targetPath: string }): string {
  const where = a.targetPath.charAt(0).toLowerCase() + a.targetPath.slice(1);
  if (a.operation === "insert") {
    if (a.position === "before") return `Insert a new clause before ${where}`;
    if (a.position === "after") return `Insert a new clause after ${where}`;
    if (a.position === "sub") return `Insert a new subclause in ${where}`;
    return `Insert words in ${where}`;
  }
  return a.rangeStart === null ? `${OPERATIONS[a.operation]} ${where}` : `${OPERATIONS[a.operation]} words in ${where}`;
}
