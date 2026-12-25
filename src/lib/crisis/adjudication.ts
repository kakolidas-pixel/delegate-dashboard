/** What the Board sends about collation and adjudication, and what it is sent back. Board only. */
import { z } from "zod";
import { TYPE_LABELS } from "./documents";
import { id } from "./types";

export const LINK_RELATIONS = ["conflicts", "depends_on", "related"] as const;
export type LinkRelation = (typeof LINK_RELATIONS)[number];
export const RELATION_LABELS: Record<LinkRelation, string> = { conflicts: "conflicts with", depends_on: "depends on", related: "is related to" };

/** The submissions that are adjudicated. Agreements are kept in the Diplomatic Registry. */
export const ADJUDICABLE = ["directive", "communique", "press_release"] as const;
export type Adjudicable = (typeof ADJUDICABLE)[number];
export const isAdjudicable = (type: keyof typeof TYPE_LABELS): type is Adjudicable => (ADJUDICABLE as readonly string[]).includes(type);

export const OUTCOMES = {
  executed: "Executed",
  partially_executed: "Partially executed",
  unsuccessful: "Unsuccessful",
  deferred: "Deferred",
  interrupted: "Interrupted",
  infeasible: "Infeasible",
  withdrawn: "Withdrawn",
  clarification_required: "Clarification required",
} as const;
export type Outcome = keyof typeof OUTCOMES;
export const OUTCOME_KEYS = Object.keys(OUTCOMES) as [Outcome, ...Outcome[]];

/** Authorising, starting and finishing an action are recorded apart. */
export const PROGRESS = { none: "Not authorised", authorised: "Authorised", initiated: "Initiated", completed: "Completed" } as const;
export type Progress = keyof typeof PROGRESS;
export const PROGRESS_KEYS = Object.keys(PROGRESS) as [Progress, ...Progress[]];

/** Only combinations that contradict themselves are refused. Everything else is the Board's judgement. */
export function outcomeProblem(outcome: Outcome, progress: Progress): string | null {
  if (outcome === "executed" && progress !== "completed") return "An action recorded as executed has been completed.";
  if (progress === "completed" && outcome !== "executed" && outcome !== "partially_executed") return "A completed action is recorded as executed or partially executed.";
  if (outcome === "interrupted" && progress !== "initiated") return "Only an action that has been initiated can be interrupted.";
  if ((outcome === "infeasible" || outcome === "clarification_required") && progress !== "none") return `${OUTCOMES[outcome]} means nothing was authorised.`;
  return null;
}

/** Outcomes under which no consequence is published from the file. */
export const NO_CONSEQUENCE: readonly Outcome[] = ["withdrawn", "clarification_required"];

const text = (max: number) => z.string().trim().min(1).max(max);
const revision = z.number().int().min(1);
const caseTarget = { caseId: id, expectedRevision: revision };
const documentIds = z.array(id).min(1).max(20);

export const AdjudicationCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("case.create"), title: text(200), documentIds }),
  z.strictObject({ type: z.literal("case.update"), ...caseTarget, title: text(200), assigneeId: z.number().int().positive().nullable() }),
  z.strictObject({ type: z.literal("case.add"), ...caseTarget, documentIds }),
  z.strictObject({ type: z.literal("case.remove"), ...caseTarget, documentId: id }),
  /** Says the newest submitted version has been read. */
  z.strictObject({ type: z.literal("case.read"), ...caseTarget, documentId: id, version: revision }),
  z.strictObject({
    type: z.literal("case.decide"),
    ...caseTarget,
    outcome: z.enum(OUTCOME_KEYS),
    progress: z.enum(PROGRESS_KEYS),
    account: z.string().max(20_000).default(""),
    /** Set after the Board has been told of open conflicts or dependencies. */
    acknowledged: z.boolean().default(false),
  }),
  /** A draft change set that follows from the recorded outcome. */
  z.strictObject({ type: z.literal("changes.start"), caseId: id, title: text(200) }),
  z.strictObject({ type: z.literal("note.add"), caseId: id, body: text(4000) }),
  z.strictObject({ type: z.literal("link.add"), fromId: id, toId: id, relation: z.enum(LINK_RELATIONS), note: z.string().trim().max(500).default("") }),
  z.strictObject({ type: z.literal("link.remove"), fromId: id, toId: id, relation: z.enum(LINK_RELATIONS) }),
  z.strictObject({ type: z.literal("clarify.ask"), documentId: id, question: text(4000) }),
  z.strictObject({ type: z.literal("clarify.cancel"), clarificationId: id }),
  /** Tells the authors and joint signatories the recorded outcome. Changes nothing in the world. */
  z.strictObject({ type: z.literal("outcome.release"), ...caseTarget, message: z.string().trim().max(4000).default("") }),
]);
export type AdjudicationCommand = z.output<typeof AdjudicationCommand>;

/** An outcome as a delegation is told it. */
export type ReleasedOutcome = { id: string; documentId: string; version: number; outcome: Outcome; progress: Progress; message: string; at: number };

export type Clarification = { id: string; documentId: string; version: number; question: string; askedAt: number; answer: string | null; answeredAt: number | null; cancelled: boolean };
