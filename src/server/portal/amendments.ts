/** Submission windows as read, and proposals as delegations send them. The Board's handling is in ../legislation. */
import { and, asc, desc, eq, inArray, max, ne } from "drizzle-orm";
import { captureTarget, describe, stripClause, type AmendmentSubmission, type Content } from "../../lib/amendment";
import { findIn, isStaleAgainst } from "../../lib/legislation/apply";
import type { Resolution } from "../../lib/resolution/types";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { agenda, amendment, amendmentWindow, committee, document, documentVersion, resolutionState } from "../db/schema";
import { PortalError, readControls } from "./controls";

export type Reader = Pick<Db, "select">;
export type AmendmentRow = typeof amendment.$inferSelect;
export const MAX_PER_DELEGATION = 30;

/**
 * A resolution delegates may read, at its latest version: the verified text, or
 * the working text once an amendment has been adopted. `baseline` is the verified
 * text the integrity rule counts against.
 */
export function verified(db: Reader, documentId: number) {
  const row = db.select().from(document).where(and(eq(document.id, documentId), inArray(document.status, ["approved", "correcting"]))).get();
  if (!row) return null;
  const versions = db.select().from(documentVersion).where(eq(documentVersion.documentId, row.id)).orderBy(desc(documentVersion.number)).all();
  const version = versions[0]!;
  const registered = versions.find((v) => v.kind === "verified")!;
  const resolution = JSON.parse(version.content) as Resolution;
  const code = db.select().from(agenda).where(eq(agenda.id, row.agendaId)).get()!.code;
  const content: Content = { preamble: resolution.preamble.map(stripClause), operative: resolution.operative.map(stripClause) };
  return {
    id: row.id,
    agendaId: row.agendaId,
    status: row.status,
    agenda: code,
    reference: `${db.select().from(committee).get()!.abbreviation}/${code}/${row.number}`,
    version: version.number,
    resolution,
    content,
    baseline: version === registered ? resolution : (JSON.parse(registered.content) as Resolution),
    amended: version !== registered,
    state: db.select().from(resolutionState).where(eq(resolutionState.documentId, row.id)).get() ?? null,
  };
}
export type Verified = NonNullable<ReturnType<typeof verified>>;

export function windowOf(db: Reader, documentId: number, now: number) {
  const row = db.select().from(amendmentWindow).where(eq(amendmentWindow.documentId, documentId)).get();
  return row ? { deadline: row.deadline.getTime(), open: !row.closedAt && now < row.deadline.getTime(), revision: row.revision } : null;
}

/** True once the words a proposal refers to are no longer what it quoted. It is never re-aimed. */
export const isStale = (row: AmendmentRow, doc: Pick<Verified, "resolution">) => isStaleAgainst(doc.resolution, row);

export const listOf = (db: Reader, documentId: number) =>
  db.select().from(amendment).where(eq(amendment.documentId, documentId)).orderBy(asc(amendment.number)).all();

/** Admitted proposals in order of consideration. Those folded into another are heard as part of it. */
export const inOrder = (rows: AmendmentRow[]) =>
  rows.filter((a) => a.status === "admitted" && a.consolidatedInto === null).sort((a, b) => a.consideration! - b.consideration! || a.number - b.number);

/** The wording that would be applied: the submitted words, unless the Board set a consolidated form. */
export const wordingOf = (a: AmendmentRow) => a.consolidatedText ?? a.proposedText;
export const changeOf = (a: AmendmentRow) => ({
  id: a.id,
  number: a.number,
  operation: a.operation,
  targetId: a.targetId,
  rangeStart: a.rangeStart,
  rangeEnd: a.rangeEnd,
  position: a.position,
  originalText: a.originalText,
  proposedText: wordingOf(a),
});

const count = (numbers: number[]) => (numbers.length === 1 ? `amendment ${numbers[0]}` : `amendments ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`);

/** `rows` are every proposal on the resolution, so that consolidation can be read from them. */
export function viewOf(a: AmendmentRow, doc: Pick<Verified, "resolution">, rows: AmendmentRow[]) {
  const lead = a.consolidatedInto === null ? null : (rows.find((r) => r.id === a.consolidatedInto) ?? null);
  const sources = rows.filter((r) => r.consolidatedInto === a.id).map((r) => r.number);
  // Named by where the clause is now; the number it had when submitted stays in the record.
  const path = findIn(doc.resolution, a.targetId)?.path ?? a.targetPath;
  const outcome = lead ? lead.outcome : a.outcome;
  return {
    id: a.id,
    number: a.number,
    operation: a.operation,
    summary: describe({ ...a, targetPath: path }),
    originalText: a.originalText,
    proposedText: wordingOf(a),
    outcome,
    stale: !outcome && isStale(a, doc),
    baseVersion: a.baseVersion,
    note: lead
      ? `Considered as part of amendment ${lead.number}.`
      : sources.length
        ? `Consolidated with ${count(sources)}.${a.consolidatedText !== null ? " Wording set by the Board." : ""}`
        : "",
  };
}

/** Why a new proposal would be refused now, or null. */
export function submissionRefusal(db: Reader, documentId: number, now: number): string | null {
  const controls = readControls(db);
  if (!controls.portal) return "The Delegate Portal is closed.";
  if (!controls.amendments) return "The Board has not opened amendment submissions.";
  const state = db.select().from(resolutionState).where(eq(resolutionState.documentId, documentId)).get();
  if (state?.scrappedAt) return "This resolution has been scrapped.";
  if (state?.disposition) return `This resolution has been ${state.disposition}.`;
  if (state?.finalisedAt) return "The final text of this resolution has been published.";
  const window = windowOf(db, documentId, now);
  if (!window) return "No submission window has been opened for this resolution.";
  if (!window.open) return "The submission window for this resolution has closed.";
  return null;
}

/** One delegation's proposal. `now` is the moment the server has the whole request. */
export function submitAmendment(db: Db, who: { id: number; name: string }, input: AmendmentSubmission, now = Date.now()): number {
  return db.transaction(
    (tx) => {
      if (!readControls(tx).portal) throw new PortalError("The Delegate Portal is closed.", 403);
      // A repeat of a request already accepted gets the same receipt, even after the deadline.
      const sent = tx.select().from(amendment).where(and(eq(amendment.delegationId, who.id), eq(amendment.requestKey, input.requestKey))).get();
      if (sent) return sent.id;
      const doc = verified(tx, input.documentId);
      if (!doc) throw new PortalError("That resolution is not available.", 404);
      const refusal = submissionRefusal(tx, doc.id, now);
      if (refusal) throw new PortalError(refusal, 403);
      if (input.baseVersion !== doc.version) throw new PortalError("The text changed while you were writing. Read the new version and choose the clause again.", 409);
      const target = captureTarget(doc.content, input);
      if ("error" in target) throw new PortalError(target.error);

      const mine = tx.select().from(amendment).where(and(eq(amendment.documentId, doc.id), eq(amendment.delegationId, who.id), ne(amendment.status, "declined"))).all();
      const same = mine.find(
        (a) =>
          a.operation === input.operation && a.targetId === input.clauseId && a.position === input.position &&
          a.rangeStart === (input.range?.start ?? null) && a.rangeEnd === (input.range?.end ?? null) &&
          a.proposedText === input.proposedText && a.originalText === target.originalText,
      );
      if (same) return same.id;
      if (mine.length >= MAX_PER_DELEGATION) throw new PortalError(`A delegation may have ${MAX_PER_DELEGATION} proposals on one resolution. Speak to the Board.`);

      const number = (tx.select({ n: max(amendment.number) }).from(amendment).where(eq(amendment.documentId, doc.id)).get()?.n ?? 0) + 1;
      const row = tx
        .insert(amendment)
        .values({
          documentId: doc.id, number, delegationId: who.id, baseVersion: doc.version, operation: input.operation,
          targetId: input.clauseId, targetPath: target.targetPath, rangeStart: input.range?.start ?? null, rangeEnd: input.range?.end ?? null,
          position: input.position, originalText: target.originalText, proposedText: input.proposedText, justification: input.justification,
          submittedAt: new Date(now), requestKey: input.requestKey,
        })
        .returning()
        .get();
      recordAudit(tx, { actorKind: "delegate", actorId: who.id, actorLabel: who.name, action: "amendment.submitted", subject: `document:${doc.id}`, detail: { amendment: row.id, number, baseVersion: doc.version, target: input.clauseId } });
      return row.id;
    },
    { behavior: "immediate" },
  );
}
