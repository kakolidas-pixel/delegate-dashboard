/**
 * The Board's collation and adjudication of submissions. Grouping, links and notes
 * are the Board's own working record and change nothing in the world. A recorded
 * outcome is an `adjudication` object, and consequences follow only through a
 * draft change set the Board publishes itself. Nothing here runs by itself.
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { isAdjudicable, NO_CONSEQUENCE, OUTCOMES, outcomeProblem, type AdjudicationCommand, type Clarification, type LinkRelation, type Outcome, type Progress } from "../../lib/crisis/adjudication";
import { simulationTime } from "../../lib/crisis/clocks";
import type { DocumentView } from "../../lib/crisis/documents";
import { isHeld } from "../../lib/crisis/types";
import type { Db } from "../db/client";
import {
  crisisAdjudicationDocument,
  crisisCase,
  crisisCaseDocument,
  crisisCaseNote,
  crisisChange,
  crisisChangeset,
  crisisClarification,
  crisisOutcomeRelease,
  crisisDocumentLink,
  crisisEntity,
  crisisInstance,
} from "../db/crisis-schema";
import { ebUser } from "../db/schema";
import type { Actor } from "../proceedings";
import { audit, createChangeset, revisionsOf, theInstance, type Reader, type Tx } from "./changes";
import { change } from "./diplomacy";
import { documentRow, documentsOf, documentView, roster } from "./documents";
import { editorPage } from "./editor";
import { refuse, stale } from "./errors";
import { presentNow } from "./presence";

type CaseRow = typeof crisisCase.$inferSelect;

const caseRow = (db: Reader, instanceId: number, caseId: string) =>
  db.select().from(crisisCase).where(and(eq(crisisCase.instanceId, instanceId), eq(crisisCase.id, caseId))).get() ?? refuse("That file does not exist.", 404);
const membersOf = (db: Reader, instanceId: number, caseId?: string) =>
  db.select().from(crisisCaseDocument).where(caseId ? and(eq(crisisCaseDocument.instanceId, instanceId), eq(crisisCaseDocument.caseId, caseId)) : eq(crisisCaseDocument.instanceId, instanceId)).all();
const linksOf = (db: Reader, instanceId: number) => db.select().from(crisisDocumentLink).where(eq(crisisDocumentLink.instanceId, instanceId)).all();
const clarificationsOf = (db: Reader, instanceId: number) =>
  db.select().from(crisisClarification).where(eq(crisisClarification.instanceId, instanceId)).orderBy(asc(crisisClarification.askedAt), asc(crisisClarification.id)).all();

export const clarificationView = (c: typeof crisisClarification.$inferSelect): Clarification => ({
  id: c.id,
  documentId: c.documentId,
  version: c.version,
  question: c.question,
  askedAt: c.askedAt,
  answer: c.answer,
  answeredAt: c.answeredAt,
  cancelled: c.cancelledAt !== null,
});

/** A submission the Board may adjudicate: sent, and of a kind that is adjudicated. */
function submission(db: Reader, instanceId: number, documentId: string) {
  const row = documentRow(db, instanceId, documentId);
  if (!row?.submittedVersion || !isAdjudicable(row.type)) return refuse("That submission does not exist.", 404);
  return { ...row, submittedVersion: row.submittedVersion };
}

function decisionOf(db: Reader, row: CaseRow) {
  if (!row.adjudicationId) return null;
  const entity = db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, row.instanceId), eq(crisisEntity.id, row.adjudicationId))).get();
  if (!entity || entity.retiredAt) return null;
  const data = JSON.parse(entity.data) as { outcome: Outcome; progress: Progress; notes: string };
  return { entityId: entity.id, outcome: data.outcome, progress: data.progress, account: data.notes };
}

const titleOf = (view: DocumentView) => view.versions.find((v) => v.number === view.submittedVersion)?.title ?? "Untitled";

/** Reads everything once, so that warnings and the page agree with each other. */
function collate(db: Reader, instanceId: number) {
  const views = new Map(
    documentsOf(db, instanceId).flatMap((row) => {
      const view = isAdjudicable(row.type) ? documentView(db, row, null) : null;
      return view?.submittedVersion ? [[row.id, view] as const] : [];
    }),
  );
  const cases = db.select().from(crisisCase).where(eq(crisisCase.instanceId, instanceId)).orderBy(asc(crisisCase.createdAt), asc(crisisCase.id)).all();
  const members = membersOf(db, instanceId);
  const links = linksOf(db, instanceId);
  const clarifications = clarificationsOf(db, instanceId);
  const decisions = new Map(cases.map((c) => [c.id, decisionOf(db, c)]));
  return { views, cases, members, links, clarifications, decisions };
}
type Collation = ReturnType<typeof collate>;

/** What the Board should know before recording an outcome. None of it decides anything. */
function warningsFor(all: Collation, caseId: string): string[] {
  const mine = new Set(all.members.filter((m) => m.caseId === caseId).map((m) => m.documentId));
  const name = (id: string) => {
    const view = all.views.get(id);
    return view ? `“${titleOf(view)}”` : "a submission";
  };
  const out: string[] = [];
  for (const link of all.links) {
    if (link.relation === "conflicts" && (mine.has(link.fromId) || mine.has(link.toId))) out.push(`${name(link.fromId)} conflicts with ${name(link.toId)}${link.note ? `: ${link.note}` : "."}`);
    if (link.relation === "depends_on" && mine.has(link.fromId)) {
      const other = all.members.find((m) => m.documentId === link.toId);
      const progress = other ? all.decisions.get(other.caseId)?.progress : undefined;
      if (progress !== "completed") out.push(`${name(link.fromId)} depends on ${name(link.toId)}, which is not recorded as completed.`);
    }
  }
  for (const c of all.clarifications) if (mine.has(c.documentId) && c.answeredAt === null && c.cancelledAt === null) out.push(`A clarification asked about ${name(c.documentId)} is unanswered.`);
  return out;
}

const touch = (tx: Tx, row: CaseRow, actor: Actor, now: number, set: Partial<CaseRow> = {}) =>
  tx
    .update(crisisCase)
    .set({ ...set, revision: row.revision + 1, updatedBy: actor.name, updatedAt: now })
    .where(and(eq(crisisCase.instanceId, row.instanceId), eq(crisisCase.id, row.id)))
    .run();

function current(tx: Tx, instanceId: number, caseId: string, expectedRevision: number) {
  const row = caseRow(tx, instanceId, caseId);
  if (row.revision !== expectedRevision) throw stale();
  return row;
}

function addDocuments(tx: Tx, instanceId: number, caseId: string, documentIds: string[]) {
  for (const documentId of new Set(documentIds)) {
    const row = submission(tx, instanceId, documentId);
    const held = membersOf(tx, instanceId).find((m) => m.documentId === documentId);
    if (held) refuse("One of those submissions is already in a file.", 409);
    tx.insert(crisisCaseDocument).values({ instanceId, caseId, documentId, readVersion: row.submittedVersion }).run();
  }
}

/** True if following "depends on" from `from` arrives at `target`. */
function reaches(links: { fromId: string; toId: string; relation: LinkRelation }[], from: string, target: string) {
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const next = queue.pop()!;
    if (next === target) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    for (const l of links) if (l.relation === "depends_on" && l.fromId === next) queue.push(l.toId);
  }
  return false;
}

/** Symmetric links are stored one way round, so that each is recorded once. */
const ends = (fromId: string, toId: string, relation: LinkRelation) => (relation !== "depends_on" && toId < fromId ? { fromId: toId, toId: fromId } : { fromId, toId });

export function adjudicate(db: Db, actor: Actor, instanceId: number, command: AdjudicationCommand, now = Date.now()): { caseId?: string; draftId?: string } {
  return db.transaction(
    (tx) => {
      const instance = theInstance(tx, instanceId);
      if (instance.status === "concluded") refuse("That crisis has concluded. Its record is closed.");
      const log = (action: string, subject: string, detail?: object) => audit(tx, actor, instanceId, `crisis.${action}`, subject, detail);
      switch (command.type) {
        case "case.create": {
          const caseId = randomUUID();
          tx.insert(crisisCase).values({ instanceId, id: caseId, title: command.title, createdBy: actor.name, createdAt: now, updatedBy: actor.name, updatedAt: now }).run();
          addDocuments(tx, instanceId, caseId, command.documentIds);
          log("case_opened", `crisis_case:${caseId}`, { documents: command.documentIds });
          return { caseId };
        }
        case "case.update": {
          const row = current(tx, instanceId, command.caseId, command.expectedRevision);
          if (command.assigneeId !== null && !tx.select({ id: ebUser.id }).from(ebUser).where(and(eq(ebUser.id, command.assigneeId), isNull(ebUser.disabledAt))).get()) refuse("That Board member does not exist.");
          touch(tx, row, actor, now, { title: command.title, assigneeId: command.assigneeId });
          log("case_updated", `crisis_case:${row.id}`, { title: command.title, assigneeId: command.assigneeId });
          return { caseId: row.id };
        }
        case "case.add": {
          const row = current(tx, instanceId, command.caseId, command.expectedRevision);
          addDocuments(tx, instanceId, row.id, command.documentIds);
          touch(tx, row, actor, now);
          log("case_documents_added", `crisis_case:${row.id}`, { documents: command.documentIds });
          return { caseId: row.id };
        }
        case "case.remove": {
          const row = current(tx, instanceId, command.caseId, command.expectedRevision);
          if (row.adjudicationId) {
            const answered = tx
              .select()
              .from(crisisAdjudicationDocument)
              .where(and(eq(crisisAdjudicationDocument.instanceId, instanceId), eq(crisisAdjudicationDocument.adjudicationId, row.adjudicationId), eq(crisisAdjudicationDocument.documentId, command.documentId)))
              .get();
            if (answered) refuse("The recorded decision answers that submission. It stays in the file.");
          }
          tx.delete(crisisCaseDocument)
            .where(and(eq(crisisCaseDocument.instanceId, instanceId), eq(crisisCaseDocument.caseId, row.id), eq(crisisCaseDocument.documentId, command.documentId)))
            .run();
          touch(tx, row, actor, now);
          log("case_document_removed", `crisis_case:${row.id}`, { document: command.documentId });
          return { caseId: row.id };
        }
        case "case.read": {
          const row = current(tx, instanceId, command.caseId, command.expectedRevision);
          const doc = submission(tx, instanceId, command.documentId);
          if (doc.submittedVersion !== command.version) refuse("A newer version has arrived. Read it first.", 409);
          tx.update(crisisCaseDocument)
            .set({ readVersion: command.version })
            .where(and(eq(crisisCaseDocument.instanceId, instanceId), eq(crisisCaseDocument.caseId, row.id), eq(crisisCaseDocument.documentId, command.documentId)))
            .run();
          touch(tx, row, actor, now);
          return { caseId: row.id };
        }
        case "case.decide": {
          const row = current(tx, instanceId, command.caseId, command.expectedRevision);
          const problem = outcomeProblem(command.outcome, command.progress);
          if (problem) refuse(problem);
          const members = membersOf(tx, instanceId, row.id);
          if (!members.length) refuse("The file holds no submission.");
          const docs = members.map((m) => ({ ...m, doc: submission(tx, instanceId, m.documentId) }));
          if (docs.some((d) => d.doc.submittedVersion !== d.readVersion)) refuse("A submission in this file has a newer version than the one read. Read it and mark it read.", 409);
          if (docs.every((d) => d.doc.status === "withdrawn") && command.outcome !== "withdrawn") refuse("Every submission in this file has been withdrawn. Record it as withdrawn.");
          if (command.outcome === "withdrawn" && !docs.some((d) => d.doc.status === "withdrawn")) refuse("Nothing in this file has been withdrawn by its author.");
          const warnings = warningsFor(collate(tx, instanceId), row.id);
          if (warnings.length && !command.acknowledged) refuse(`Check these first, then confirm: ${warnings.join(" ")}`, 409);
          const existing = decisionOf(tx, row);
          const entityId = change(
            tx as unknown as Db,
            actor,
            instanceId,
            `Adjudication: ${row.title}`,
            { op: existing ? "update" : "create", ...(existing ? { entityId: existing.entityId } : {}), kind: "adjudication", data: { title: row.title, outcome: command.outcome, progress: command.progress, notes: command.account } },
            now,
          );
          tx.delete(crisisAdjudicationDocument)
            .where(and(eq(crisisAdjudicationDocument.instanceId, instanceId), eq(crisisAdjudicationDocument.adjudicationId, entityId)))
            .run();
          for (const d of docs) tx.insert(crisisAdjudicationDocument).values({ instanceId, adjudicationId: entityId, documentId: d.documentId }).run();
          touch(tx, row, actor, now, { adjudicationId: entityId });
          log("case_decided", `crisis_case:${row.id}`, { outcome: command.outcome, progress: command.progress, acknowledged: warnings });
          return { caseId: row.id };
        }
        case "changes.start": {
          const row = caseRow(tx, instanceId, command.caseId);
          const decision = decisionOf(tx, row) ?? refuse("Record an outcome before drafting its consequences.");
          if (NO_CONSEQUENCE.includes(decision.outcome)) refuse(`The outcome recorded is “${OUTCOMES[decision.outcome]}”. No consequence follows from it.`);
          const draftId = createChangeset(tx as unknown as Db, actor, instanceId, { title: command.title, basis: "adjudication", basisEntityId: decision.entityId }, now);
          return { caseId: row.id, draftId };
        }
        case "note.add": {
          const row = caseRow(tx, instanceId, command.caseId);
          tx.insert(crisisCaseNote).values({ instanceId, id: randomUUID(), caseId: row.id, body: command.body, author: actor.name, at: now }).run();
          log("case_note_added", `crisis_case:${row.id}`);
          return { caseId: row.id };
        }
        case "link.add": {
          if (command.fromId === command.toId) refuse("A submission is not linked to itself.");
          submission(tx, instanceId, command.fromId);
          submission(tx, instanceId, command.toId);
          const { fromId, toId } = ends(command.fromId, command.toId, command.relation);
          if (command.relation === "depends_on" && reaches(linksOf(tx, instanceId), toId, fromId)) refuse("Those two would then depend on each other.");
          const added = tx.insert(crisisDocumentLink).values({ instanceId, fromId, toId, relation: command.relation, note: command.note, createdBy: actor.name, createdAt: now }).onConflictDoNothing().run().changes;
          if (!added) refuse("That is already recorded.", 409);
          log("link_added", `crisis_document:${fromId}`, { toId, relation: command.relation });
          return {};
        }
        case "link.remove": {
          const { fromId, toId } = ends(command.fromId, command.toId, command.relation);
          const removed = tx
            .delete(crisisDocumentLink)
            .where(and(eq(crisisDocumentLink.instanceId, instanceId), eq(crisisDocumentLink.fromId, fromId), eq(crisisDocumentLink.toId, toId), eq(crisisDocumentLink.relation, command.relation)))
            .run().changes;
          if (!removed) refuse("That link has already been removed.", 409);
          log("link_removed", `crisis_document:${fromId}`, { toId, relation: command.relation });
          return {};
        }
        case "outcome.release": {
          const row = current(tx, instanceId, command.caseId, command.expectedRevision);
          const decision = decisionOf(tx, row) ?? refuse("Record an outcome before releasing it.");
          const answered = tx
            .select({ documentId: crisisAdjudicationDocument.documentId })
            .from(crisisAdjudicationDocument)
            .where(and(eq(crisisAdjudicationDocument.instanceId, instanceId), eq(crisisAdjudicationDocument.adjudicationId, decision.entityId)))
            .all();
          const members = membersOf(tx, instanceId, row.id);
          const decidedAt = revisionsOf(tx, instanceId, decision.entityId)[0]!.at;
          if (answered.some((a) => (submission(tx, instanceId, a.documentId).submittedAt ?? 0) > decidedAt)) refuse("A newer version has arrived since the decision was recorded. Read it and record the decision again.", 409);
          let released = 0;
          for (const { documentId } of answered) {
            const version = members.find((m) => m.documentId === documentId)?.readVersion;
            if (!version) continue;
            const before = tx
              .select()
              .from(crisisOutcomeRelease)
              .where(and(eq(crisisOutcomeRelease.instanceId, instanceId), eq(crisisOutcomeRelease.documentId, documentId)))
              .orderBy(asc(sql`rowid`))
              .all()
              .at(-1);
            if (before && before.version === version && before.outcome === decision.outcome && before.progress === decision.progress && before.message === command.message) continue;
            tx.insert(crisisOutcomeRelease)
              .values({ instanceId, id: randomUUID(), documentId, version, outcome: decision.outcome, progress: decision.progress, message: command.message, releasedBy: actor.name, at: now })
              .run();
            released += 1;
          }
          if (!released) refuse("The delegations have already been told exactly that.", 409);
          touch(tx, row, actor, now);
          log("outcome_released", `crisis_case:${row.id}`, { outcome: decision.outcome, progress: decision.progress, submissions: released });
          return { caseId: row.id };
        }
        case "clarify.ask": {
          const doc = submission(tx, instanceId, command.documentId);
          if (doc.status === "withdrawn") refuse("That submission has been withdrawn.");
          tx.insert(crisisClarification).values({ instanceId, id: randomUUID(), documentId: doc.id, version: doc.submittedVersion, question: command.question, askedBy: actor.name, askedAt: now }).run();
          log("clarification_asked", `crisis_document:${doc.id}`);
          return {};
        }
        case "clarify.cancel": {
          const changed = tx
            .update(crisisClarification)
            .set({ cancelledAt: now })
            .where(and(eq(crisisClarification.instanceId, instanceId), eq(crisisClarification.id, command.clarificationId), isNull(crisisClarification.answeredAt), isNull(crisisClarification.cancelledAt)))
            .run().changes;
          if (!changed) refuse("That question has already been answered or cancelled.", 409);
          log("clarification_cancelled", `crisis_clarification:${command.clarificationId}`);
          return {};
        }
      }
    },
    { behavior: "immediate" },
  );
}

/** Drafts which change an object another open draft also changes. Publishing one makes the other stale. */
function overlapsIn(drafts: { id: string; title: string; changes: { entityId: string; title: string }[] }[]) {
  return drafts.flatMap((d) =>
    d.changes.flatMap((c) => drafts.filter((o) => o.id !== d.id && o.changes.some((x) => x.entityId === c.entityId)).map((o) => ({ draftId: d.id, object: c.title, otherDraft: o.title }))),
  );
}

export function adjudicationDesk(db: Db, actor: Actor, now = Date.now()) {
  // As in the World Editor: a running live crisis comes before a rehearsal.
  const page = editorPage(db, {}, now);
  const instanceId = page.instanceId;
  const base = { me: actor.id, instanceId, title: page.title, rehearsal: page.rehearsal, closed: page.closed };
  const board = db.select({ id: ebUser.id, name: ebUser.displayName }).from(ebUser).where(isNull(ebUser.disabledAt)).all();
  const present = presentNow(now);
  if (!instanceId) return { ...base, board, present, delegations: [], submissions: [], cases: [], overlaps: [], held: [] };

  return db.transaction((tx) => {
    const all = collate(tx, instanceId);
    const instance = tx.select().from(crisisInstance).where(eq(crisisInstance.id, instanceId)).get()!;
    const notes = tx.select().from(crisisCaseNote).where(eq(crisisCaseNote.instanceId, instanceId))// Notes are never deleted, so the row number is the order they were written in.
      .orderBy(asc(crisisCaseNote.at), asc(sql`rowid`))
      .all();
    const changesets = tx.select().from(crisisChangeset).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.basis, "adjudication"))).orderBy(asc(crisisChangeset.createdAt)).all();
    const counts = changesets.length
      ? tx.select({ id: crisisChange.changesetId }).from(crisisChange).where(and(eq(crisisChange.instanceId, instanceId), inArray(crisisChange.changesetId, changesets.map((c) => c.id)))).all()
      : [];
    const sim = simulationTime(instance, now);
    return {
      ...base,
      board,
      present,
      delegations: roster(tx).map(({ id, name }) => ({ id, name })),
      submissions: [...all.views.values()].map((view) => ({
        view,
        caseId: all.members.find((m) => m.documentId === view.id)?.caseId ?? null,
        links: all.links.flatMap((l) =>
          l.fromId === view.id || l.toId === view.id ? [{ fromId: l.fromId, toId: l.toId, relation: l.relation, note: l.note, other: titleOf(all.views.get(l.fromId === view.id ? l.toId : l.fromId) ?? view) }] : [],
        ),
        clarifications: all.clarifications.filter((c) => c.documentId === view.id).map(clarificationView),
      })),
      cases: all.cases.map((row) => {
        const decision = all.decisions.get(row.id) ?? null;
        const answered = decision
          ? new Set(tx.select({ id: crisisAdjudicationDocument.documentId }).from(crisisAdjudicationDocument).where(and(eq(crisisAdjudicationDocument.instanceId, instanceId), eq(crisisAdjudicationDocument.adjudicationId, decision.entityId))).all().map((r) => r.id))
          : null;
        return {
          id: row.id,
          title: row.title,
          assigneeId: row.assigneeId,
          revision: row.revision,
          updatedBy: row.updatedBy,
          updatedAt: row.updatedAt,
          documents: all.members.filter((m) => m.caseId === row.id).map((m) => {
            const view = all.views.get(m.documentId)!;
            return {
              id: m.documentId,
              readVersion: m.readVersion,
              newer: view.submittedVersion !== m.readVersion,
              withdrawn: view.status === "withdrawn",
              sinceDecision: answered !== null && !answered.has(m.documentId),
            };
          }),
          decision: decision && {
            ...decision,
            history: revisionsOf(tx, instanceId, decision.entityId).map((r) => {
              const data = JSON.parse(r.data) as { outcome: Outcome; progress: Progress };
              return { revision: r.revision, at: r.at, outcome: data.outcome, progress: data.progress };
            }),
          },
          released: tx
            .select({ documentId: crisisOutcomeRelease.documentId, outcome: crisisOutcomeRelease.outcome, progress: crisisOutcomeRelease.progress, message: crisisOutcomeRelease.message, releasedBy: crisisOutcomeRelease.releasedBy, at: crisisOutcomeRelease.at })
            .from(crisisOutcomeRelease)
            .where(eq(crisisOutcomeRelease.instanceId, instanceId))
            .orderBy(asc(sql`rowid`))
            .all()
            .filter((r) => all.members.some((m) => m.caseId === row.id && m.documentId === r.documentId)),
          warnings: warningsFor(all, row.id),
          notes: notes.filter((n) => n.caseId === row.id).map((n) => ({ id: n.id, body: n.body, author: n.author, at: n.at })),
          drafts: changesets
            .filter((c) => decision && c.basisEntityId === decision.entityId)
            .map((c) => ({ id: c.id, title: c.title, status: c.status, changes: counts.filter((x) => x.id === c.id).length })),
        };
      }),
      overlaps: overlapsIn(page.drafts),
      held: page.objects
        .filter((o) => o.kind === "development" && isHeld(o.data))
        .map((o) => {
          const d = o.data as { title: string; timing: "delayed" | "conditional"; dueAt?: number; triggerCondition?: string };
          return { entityId: o.id, title: d.title, timing: d.timing, dueAt: d.dueAt ?? null, triggerCondition: d.triggerCondition ?? "", due: d.timing === "delayed" && d.dueAt !== undefined && d.dueAt <= sim };
        }),
    };
  });
}
export type AdjudicationDesk = ReturnType<typeof adjudicationDesk>;
export type CaseView = AdjudicationDesk["cases"][number];
export type SubmissionView = AdjudicationDesk["submissions"][number];
