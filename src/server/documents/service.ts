/**
 * The registry of submitted drafts: what may be done to each, by whom, and the
 * record of it. Documents carry their own revision for concurrent edits.
 */
import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { extractResolution } from "../../lib/resolution/extract";
import { changes, walk } from "../../lib/resolution/tree";
import { Box, Resolution, type DocumentStatus, type PageText, type Warning } from "../../lib/resolution/types";
import { validateResolution, type RollCall, type SignatoryCheck } from "../../lib/resolution/validate";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { agenda, attendance, auditEvent, committee, delegation, document, documentExtraction, documentVersion, session } from "../db/schema";
import { checkPdf, readOriginal, sha256Of, storeOriginal, UploadRefused } from "./storage";

export type Actor = { id: number; name: string };
/** A delegation submits a file and does nothing else to a document. */
export type Submitter = Actor & { delegate?: boolean };
export class DocumentError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}
const refuse = (message: string, status?: number): never => {
  throw new DocumentError(message, status);
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Db | Tx;
type Row = typeof document.$inferSelect;

const subjectOf = (id: number) => `document:${id}`;
const audit = (tx: Tx, actor: Submitter | null, action: string, id: number, detail?: unknown) =>
  recordAudit(tx, { actorKind: actor ? (actor.delegate ? "delegate" : "eb") : "system", actorId: actor?.id, actorLabel: actor?.name ?? "Extraction", action, subject: subjectOf(id), detail });

const found = (db: Reader, id: number): Row => db.select().from(document).where(eq(document.id, id)).get() ?? refuse("That document does not exist.", 404);

const referenceOf = (db: Reader, row: Pick<Row, "agendaId" | "number">) => {
  const code = db.select().from(agenda).where(eq(agenda.id, row.agendaId)).get()!.code;
  const short = db.select().from(committee).get()!.abbreviation;
  return `${short}/${code}/${row.number}`;
};

export const rosterNames = (db: Reader) =>
  db
    .select({ id: delegation.id, code: delegation.code, name: delegation.name, fullName: delegation.fullName, voting: delegation.voting, removedAt: delegation.removedAt })
    .from(delegation)
    .orderBy(asc(delegation.position), asc(delegation.name))
    .all()
    .filter((d) => !d.removedAt);

/** Attendance from the most recent session in which a roll was taken. */
export function latestRollCall(db: Reader): RollCall {
  const latest = db
    .select({ id: session.id, number: session.number })
    .from(session)
    .innerJoin(attendance, eq(attendance.sessionId, session.id))
    .orderBy(desc(session.number))
    .limit(1)
    .get();
  if (!latest) return null;
  const marks = new Map(db.select().from(attendance).where(eq(attendance.sessionId, latest.id)).all().map((a) => [a.delegationId, a.status]));
  return {
    sessionNumber: latest.number,
    members: rosterNames(db).map((d) => ({ id: d.id, name: d.name, voting: d.voting, attendance: marks.get(d.id) ?? "pending" })),
  };
}

const submitterOf = (db: Reader, row: Pick<Row, "submittedBy">) =>
  row.submittedBy === null ? null : db.select({ name: delegation.name }).from(delegation).where(eq(delegation.id, row.submittedBy)).get()!.name;

const latestVersion = (db: Reader, documentId: number) =>
  db.select().from(documentVersion).where(eq(documentVersion.documentId, documentId)).orderBy(desc(documentVersion.number)).limit(1).get();

// ---- Submission and extraction ----

export function submitDocument(db: Db, actor: Submitter, file: { name: string; type: string; data: Uint8Array }, agendaId: number, now = new Date()): number {
  checkPdf(file.name, file.type, file.data);
  const checksum = sha256Of(file.data);
  const c = db.select().from(committee).get() ?? refuse("No committee has been set up.");
  if (!db.select().from(agenda).where(and(eq(agenda.id, agendaId), eq(agenda.committeeId, c.id))).get()) refuse("That agenda does not exist.");
  const same = db.select().from(document).where(eq(document.sha256, checksum)).all().find((d) => d.status !== "withdrawn");
  // A delegation is not told where another's file is registered.
  if (same) throw new UploadRefused(actor.delegate ? "This exact file has already been submitted. Speak to the Board." : `This exact file is already registered as ${referenceOf(db, same)}.`);

  const stored = storeOriginal(file.data);
  return db.transaction(
    (tx) => {
      const last = tx.select({ n: max(document.number) }).from(document).where(eq(document.agendaId, agendaId)).get()?.n ?? 0;
      // The name is shown, never used as a path.
      const originalName = file.name.replace(/[\p{C}/\\]/gu, "").slice(-120) || "submission.pdf";
      const row = tx
        .insert(document)
        .values({ committeeId: c.id, agendaId, number: last + 1, storageKey: stored.key, sha256: stored.sha256, sizeBytes: file.data.length, originalName, uploadedAt: now, ...(actor.delegate ? { submittedBy: actor.id } : { uploadedBy: actor.id }) })
        .returning()
        .get();
      audit(tx, actor, "document.submitted", row.id, { originalName, sizeBytes: file.data.length, sha256: checksum, reference: referenceOf(tx, row) });
      return row.id;
    },
    { behavior: "immediate" },
  );
}

/** A job cut off by a restart is read again, but not for ever. */
export function recoverInterrupted(db: Db) {
  for (const row of db.select().from(document).where(eq(document.status, "processing")).all())
    db.update(document)
      .set(row.attempts >= 3 ? { status: "failed", error: "Reading was interrupted three times." } : { status: "queued" })
      .where(eq(document.id, row.id))
      .run();
}

export function claimNext(db: Db): Row | null {
  return db.transaction(
    (tx) => {
      const row = tx.select().from(document).where(eq(document.status, "queued")).orderBy(asc(document.id)).limit(1).get();
      if (!row) return null;
      tx.update(document).set({ status: "processing", attempts: row.attempts + 1, error: null, revision: row.revision + 1 }).where(eq(document.id, row.id)).run();
      return row;
    },
    { behavior: "immediate" },
  );
}

export function finishExtraction(db: Db, id: number, result: { pages: PageText[] } | { error: string }) {
  db.transaction(
    (tx) => {
      const row = found(tx, id);
      // Withdrawn while it was being read.
      if (row.status !== "processing") return;
      if ("error" in result) {
        tx.update(document).set({ status: "failed", error: result.error, revision: row.revision + 1 }).where(eq(document.id, id)).run();
        audit(tx, null, "document.extraction_failed", id, { error: result.error });
        return;
      }
      const { resolution, warnings } = extractResolution(result.pages, rosterNames(tx));
      tx.insert(documentExtraction).values({ documentId: id, pages: JSON.stringify(result.pages) }).run();
      tx.update(document)
        .set({ status: "review", pageCount: result.pages.length, draft: JSON.stringify(resolution), warnings: JSON.stringify(warnings), revision: row.revision + 1 })
        .where(eq(document.id, id))
        .run();
      audit(tx, null, "document.extracted", id, { pages: result.pages.length, ocrPages: result.pages.filter((p) => p.method === "ocr").length, warnings: warnings.length });
    },
    { behavior: "immediate" },
  );
}

// ---- Board actions ----

const revision = z.number().int().min(1);
export const DocumentCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("save"), expectedRevision: revision, content: Resolution }),
  z.object({ type: z.literal("approve"), expectedRevision: revision, confirmed: z.literal(true) }),
  z.object({ type: z.literal("correct"), expectedRevision: revision, reason: z.string().trim().min(5, "Say why the text is being corrected.").max(500) }),
  z.object({ type: z.literal("discard"), expectedRevision: revision }),
  z.object({ type: z.literal("retry"), expectedRevision: revision }),
  z.object({ type: z.literal("withdraw"), expectedRevision: revision, reason: z.string().trim().min(5, "Say why the document is withdrawn.").max(500) }),
]);
export type DocumentCommand = z.output<typeof DocumentCommand>;

const boxKey = (b: Box) => `${b.page}:${b.x}:${b.y}:${b.w}:${b.h}`;

function requireStatus(row: Row, ...allowed: DocumentStatus[]) {
  if (!allowed.includes(row.status))
    refuse(row.status === "approved" ? "The verified text cannot be edited. Open a correction first." : "The document is not in a state that allows this.");
}

export function executeDocument(db: Db, actor: Actor, id: number, command: DocumentCommand, now = new Date()) {
  db.transaction(
    (tx) => {
      const row = found(tx, id);
      if (row.revision !== command.expectedRevision) refuse("The document changed before your action arrived. Nothing was done. Reload it and repeat if still needed.", 409);
      const set = (values: Partial<typeof document.$inferInsert>) =>
        tx.update(document).set({ ...values, revision: row.revision + 1 }).where(eq(document.id, id)).run();

      switch (command.type) {
        case "save": {
          requireStatus(row, "review", "correcting");
          const before = Resolution.parse(JSON.parse(row.draft!));
          const content = command.content;
          const ids = walk(content).map((p) => p.clause.id);
          if (new Set(ids).size !== ids.length) refuse("Two clauses share an identifier. Reload the document.");
          const ids_ = new Set(rosterNames(tx).map((d) => d.id));
          for (const p of [...content.mainSubmitters, ...content.coSubmitters, ...content.signatories])
            if (p.delegationId !== null && !ids_.has(p.delegationId)) refuse(`${p.text} is matched to a delegation that is not on the roster.`);
          // A clause may only point to places the file was actually read from.
          const pages = tx.select().from(documentExtraction).where(eq(documentExtraction.documentId, id)).orderBy(desc(documentExtraction.id)).limit(1).get();
          const read = new Set((pages ? (JSON.parse(pages.pages) as PageText[]) : []).flatMap((p) => p.lines.map((l) => boxKey(Box.parse(l)))));
          for (const p of walk(content)) p.clause.source = p.clause.source.filter((b) => read.has(boxKey(b)));
          const list = changes(before, content);
          if (!list.length) return;
          set({ draft: JSON.stringify(content) });
          audit(tx, actor, "document.corrected", id, { changes: list });
          return;
        }
        case "approve": {
          requireStatus(row, "review", "correcting");
          if (!readOriginal(row.storageKey, row.sha256)) refuse("The stored original is missing or has been altered. Do not approve it. Restore it from backup.");
          const content = Resolution.parse(JSON.parse(row.draft!));
          const previous = latestVersion(tx, id);
          const was = previous ? Resolution.parse(JSON.parse(previous.content)) : null;
          // A transcription fix does not reopen a threshold met at registration, unless the lists themselves change.
          const checkThreshold =
            !was || JSON.stringify([was.signatories, was.mainSubmitters]) !== JSON.stringify([content.signatories, content.mainSubmitters]);
          const { problems, signatories } = validateResolution(content, latestRollCall(tx), { checkThreshold });
          const blocking = problems.filter((p) => p.severity === "blocks");
          if (blocking.length) refuse(blocking[0]!.message + (blocking.length > 1 ? ` And ${blocking.length - 1} more.` : ""));
          const json = JSON.stringify(content);
          const number = (previous?.number ?? 0) + 1;
          if (previous?.content === json) refuse("Nothing has changed since the last verified version. Discard the correction instead.");
          const check: SignatoryCheck = checkThreshold ? signatories : (JSON.parse(previous!.signatoryCheck) as SignatoryCheck);
          tx.insert(documentVersion)
            .values({ documentId: id, number, content: json, contentHash: sha256Of(Buffer.from(json)), signatoryCheck: JSON.stringify(check), note: row.correctionReason, approvedBy: actor.id, approvedByName: actor.name, approvedAt: now })
            .run();
          set({ status: "approved", correctionReason: null });
          audit(tx, actor, "document.approved", id, { version: number, signatories: check });
          return;
        }
        case "correct":
          requireStatus(row, "approved");
          // A correction would replace the working text and lose what has been adopted.
          if (latestVersion(tx, id)!.kind === "amended") refuse("Amendments have been adopted into this text. It can no longer be corrected here.");
          set({ status: "correcting", correctionReason: command.reason, draft: latestVersion(tx, id)!.content });
          audit(tx, actor, "document.correction_opened", id, { reason: command.reason });
          return;
        case "discard": {
          requireStatus(row, "correcting");
          set({ status: "approved", correctionReason: null, draft: latestVersion(tx, id)!.content });
          audit(tx, actor, "document.correction_discarded", id);
          return;
        }
        case "retry":
          requireStatus(row, "failed");
          set({ status: "queued", attempts: 0, error: null });
          audit(tx, actor, "document.retried", id);
          return;
        case "withdraw":
          if (row.status === "withdrawn") refuse("The document is already withdrawn.");
          set({ status: "withdrawn" });
          audit(tx, actor, "document.withdrawn", id, { reason: command.reason, was: row.status });
          return;
      }
    },
    { behavior: "immediate" },
  );
}

// ---- Reading ----

export function listDocuments(db: Db) {
  return db.transaction((tx) =>
    tx
      .select()
      .from(document)
      .orderBy(asc(document.agendaId), asc(document.number))
      .all()
      .map((row) => {
        const current = latestVersion(tx, row.id);
        const draft = row.draft ? (JSON.parse(row.draft) as Resolution) : null;
        return {
          id: row.id,
          reference: referenceOf(tx, row),
          agendaId: row.agendaId,
          status: row.status,
          title: draft?.title ?? "",
          originalName: row.originalName,
          submittedBy: submitterOf(tx, row),
          uploadedAt: row.uploadedAt.getTime(),
          version: current?.number ?? 0,
          error: row.error,
        };
      }),
  );
}
export type DocumentSummary = ReturnType<typeof listDocuments>[number];

export function getDocument(db: Db, id: number) {
  return db.transaction((tx) => {
    const row = found(tx, id);
    const versions = tx.select().from(documentVersion).where(eq(documentVersion.documentId, id)).orderBy(asc(documentVersion.number)).all();
    const history = tx.select().from(auditEvent).where(eq(auditEvent.subject, subjectOf(id))).orderBy(desc(auditEvent.id)).limit(200).all();
    const content = row.draft ? Resolution.parse(JSON.parse(row.draft)) : null;
    const rollCall = latestRollCall(tx);
    const previous = versions.at(-1);
    const unchangedParties =
      !!previous && !!content &&
      JSON.stringify([content.signatories, content.mainSubmitters]) ===
        JSON.stringify((({ signatories, mainSubmitters }: Resolution) => [signatories, mainSubmitters])(JSON.parse(previous.content) as Resolution));
    return {
      id,
      reference: referenceOf(tx, row),
      agendaId: row.agendaId,
      status: row.status,
      revision: row.revision,
      originalName: row.originalName,
      submittedBy: submitterOf(tx, row),
      sizeBytes: row.sizeBytes,
      sha256: row.sha256,
      uploadedAt: row.uploadedAt.getTime(),
      pageCount: row.pageCount,
      error: row.error,
      correctionReason: row.correctionReason,
      content,
      warnings: row.warnings ? (JSON.parse(row.warnings) as Warning[]) : [],
      validation: content ? validateResolution(content, rollCall, { checkThreshold: !unchangedParties }) : null,
      roster: rosterNames(tx).map(({ id, code, name, fullName }) => ({ id, code, name, fullName })),
      versions: versions.map((v) => ({
        number: v.number,
        kind: v.kind,
        content: JSON.parse(v.content) as Resolution,
        approvedBy: v.approvedByName,
        approvedAt: v.approvedAt.getTime(),
        note: v.note,
        signatories: JSON.parse(v.signatoryCheck) as SignatoryCheck,
      })),
      history: history.map((h) => ({ id: h.id, at: h.at.getTime(), actor: h.actorLabel, action: h.action, detail: h.detail ? (JSON.parse(h.detail) as Record<string, unknown>) : null })),
    };
  });
}
export type DocumentDetail = ReturnType<typeof getDocument>;

/** The verified drafts, with only what the wall may show of them. */
export function approvedDocuments(db: Reader) {
  return db
    .select()
    .from(document)
    .where(inArray(document.status, ["approved", "correcting"]))
    .orderBy(asc(document.agendaId), asc(document.number))
    .all()
    .map((row) => {
      const v = latestVersion(db, row.id)!;
      const content = JSON.parse(v.content) as Resolution;
      return {
        id: row.id,
        agendaId: row.agendaId,
        reference: referenceOf(db, row),
        pageCount: row.pageCount ?? 1,
        version: v.number,
        title: content.title,
        main: content.mainSubmitters.flatMap((p) => p.delegationId ?? []),
        co: content.coSubmitters.flatMap((p) => p.delegationId ?? []),
      };
    });
}
export type ApprovedDocument = ReturnType<typeof approvedDocuments>[number];

export function originalFile(db: Db, id: number) {
  const row = found(db, id);
  const data = readOriginal(row.storageKey, row.sha256);
  if (!data) refuse("The stored original is missing or has been altered.", 500);
  return { row, data: data!, reference: referenceOf(db, row) };
}
