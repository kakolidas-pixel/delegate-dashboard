/**
 * The Board's commands and what its screens read. Requests are built here from
 * the record; answers are shown only while the text they were about is unchanged.
 * Nothing in this file writes to a document, an amendment or the proceedings.
 */
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { AI_FEATURE_KEYS, AiSettings, routeOf, TASKS, type AiFeature, type JobStatus, type Wait } from "../../lib/ai";
import { analyse, identical, type Proposal } from "../../lib/legislation/analysis";
import { walk } from "../../lib/resolution/tree";
import { askCrisis } from "../crisis/assist";
import { Resolution, type Warning } from "../../lib/resolution/types";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { aiJob, amendment, document } from "../db/schema";
import { changeOf, isStale, listOf, verified, type AmendmentRow } from "../portal/amendments";
import type { Actor } from "../proceedings";
import { CRISIS_KINDS } from "./crisis-tasks";
import { AMENDMENT_TASKS, analysisOf, askAnalysis, DOCUMENT_TASKS, sideOf, type Ref } from "./documents";
import { AiRefusal, enqueue, requireFeature } from "./enqueue";
import { queueWaits } from "./estimate";
import { cancelJobs, abortRunning, health, heldUntil, MAX_ATTEMPTS, resetConnection } from "./queue";
import { readAiSettings, writeAiSettings } from "./settings";
import { cacheKey, type Inputs, type Stored } from "./tasks";

export { AiRefusal };

type Reader = Pick<Db, "select">;
const id = z.number().int().positive();

export const AiCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("settings"), settings: AiSettings.omit({ suspended: true }), expectedRevision: z.number().int().min(0) }),
  z.object({ type: z.literal("suspend") }),
  z.object({ type: z.literal("resume") }),
  z.object({ type: z.literal("test") }),
  z.object({ type: z.literal("cancel"), jobId: id }),
  z.object({ type: z.literal("cancel_all") }),
  z.object({ type: z.literal("retry"), jobId: id }),
  z.object({ type: z.literal("analyse.structure"), documentId: id }),
  z.object({ type: z.literal("analyse.compare"), documentId: id }),
  z.object({ type: z.literal("analyse.related"), documentId: id }),
  z.object({ type: z.literal("analyse.materiality"), amendmentId: id }),
  z.object({ type: z.literal("analyse.document"), documentId: id, task: z.enum(DOCUMENT_TASKS), otherDocumentId: id.optional() }),
  z.object({ type: z.literal("analyse.amendment"), amendmentId: id, task: z.enum(AMENDMENT_TASKS) }),
  z.object({ type: z.literal("analyse.crisis"), task: z.enum(CRISIS_KINDS), caseId: z.uuid().optional(), documentId: z.uuid().optional() }),
]);
export type AiCommand = z.output<typeof AiCommand>;

// ---- What is asked ----

const LINES_PER_REQUEST = 10;
export const MAX_PAIRS = 30;
const short = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text);

function structureInputs(db: Reader, documentId: number): Inputs["structure"][] {
  const row = db.select().from(document).where(eq(document.id, documentId)).get();
  if (!row?.draft || (row.status !== "review" && row.status !== "correcting")) return [];
  const content = Resolution.parse(JSON.parse(row.draft));
  const doubts = (JSON.parse(row.warnings ?? "[]") as Warning[]).filter((w) => w.code === "unplaced" || w.code === "numbering");
  const outline = walk(content).map((p) => `${p.section} ${"> ".repeat(p.depth)}${p.clause.label} ${short(p.clause.text, 60)}`);
  const lines = doubts.map((w, i) => ({ n: i + 1, page: w.page ?? null, note: short(w.message, 300) }));
  return Array.from({ length: Math.ceil(lines.length / LINES_PER_REQUEST) }, (_, i) => ({
    title: content.title,
    outline: outline.length > 60 ? [...outline.slice(0, 60), `(${outline.length - 60} further clauses not listed)`] : outline,
    lines: lines.slice(i * LINES_PER_REQUEST, (i + 1) * LINES_PER_REQUEST),
  }));
}

/** Proposals still open to the committee whose quoted words are unchanged. */
function openProposals(db: Reader, documentId: number) {
  const doc = verified(db, documentId);
  if (!doc) return null;
  const rows = listOf(db, documentId).filter((a) => a.status !== "declined" && !a.outcome && a.consolidatedInto === null && !isStale(a, doc));
  return { doc, rows };
}

const retrievalInput = (rows: AmendmentRow[]): Inputs["retrieval"] => ({
  items: rows.map((a) => ({ n: a.number, text: `${a.operation} ${changeOf(a).proposedText || a.originalText}` })),
});

const PRIORITY = ["conflict", "overlap", "dependency", "shared_target", "related", "identical"];

type Candidate = { a: AmendmentRow; b: AmendmentRow; similarity: number | null; same: boolean };

/**
 * The pairs worth comparing: those the structure of the text connects, then those
 * an embedding search has put close together. Never every pair.
 */
function candidatePairs(db: Reader, documentId: number, retrieved: { a: number; b: number; similarity: number }[] = []): Candidate[] {
  const open = openProposals(db, documentId);
  if (!open) return [];
  const byId = new Map(open.rows.map((r) => [r.id, r]));
  const byNumber = new Map(open.rows.map((r) => [r.number, r]));
  const proposals: Proposal[] = open.rows.map(changeOf);
  const out = new Map<string, Candidate>();
  for (const f of analyse(open.doc.resolution, proposals).sort((x, y) => PRIORITY.indexOf(x.type) - PRIORITY.indexOf(y.type))) {
    const [a, b] = [byId.get(f.a)!, byId.get(f.b)!];
    out.set(`${a.number}:${b.number}`, { a, b, similarity: null, same: identical(changeOf(a), changeOf(b)) });
  }
  for (const r of retrieved) {
    const [a, b] = [byNumber.get(r.a), byNumber.get(r.b)];
    if (!a || !b) continue;
    const known = out.get(`${a.number}:${b.number}`);
    if (known) known.similarity = r.similarity;
    else out.set(`${a.number}:${b.number}`, { a, b, similarity: r.similarity, same: false });
  }
  return [...out.values()];
}

/** The answer to the latest embedding search over exactly the proposals now open. */
function retrievalFor(db: Reader, documentId: number) {
  const open = openProposals(db, documentId);
  if (!open || open.rows.length < 2) return null;
  const key = cacheKey("retrieval", retrievalInput(open.rows), readAiSettings(db));
  return db.select().from(aiJob).where(and(eq(aiJob.cacheKey, key), eq(aiJob.documentId, documentId))).orderBy(desc(aiJob.id)).limit(1).get() ?? null;
}
const retrievedPairs = (job: ReturnType<typeof retrievalFor>) => (job?.result ? (JSON.parse(job.result) as Stored<"retrieval">).pairs : []);

// ---- Queueing ----

/** Returns a line for the Board saying what was queued. */
export function executeAi(db: Db, actor: Actor, command: Exclude<AiCommand, { type: "test" }>, now = new Date()): string {
  const audit = (action: string, detail?: unknown) => recordAudit(db, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action, detail });
  const queued = (n: number) => (n ? `${n} ${n === 1 ? "request" : "requests"} queued.` : "Already asked. The answers are shown or on the way.");

  switch (command.type) {
    case "settings": {
      const current = readAiSettings(db);
      if (current.revision !== command.expectedRevision) throw new AiRefusal("The AI settings changed before yours arrived. Nothing was saved. Check them and save again.", 409);
      const next = { ...command.settings, suspended: current.suspended };
      db.transaction((tx) => {
        writeAiSettings(tx, next, current.revision + 1, now);
        recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "ai.settings_changed", detail: next });
      });
      const off = AI_FEATURE_KEYS.filter((k) => !next.features[k]);
      if (off.length) cancelJobs(db, db.select({ id: aiJob.id }).from(aiJob).where(and(inArray(aiJob.kind, off), inArray(aiJob.status, ["pending", "running"]))).all().map((j) => j.id), now);
      if (current.endpoint !== next.endpoint) {
        abortRunning();
        resetConnection();
      }
      return "Saved.";
    }
    case "suspend":
    case "resume": {
      // Never refused as stale: stopping may be urgent.
      const { revision, ...current } = readAiSettings(db);
      const suspended = command.type === "suspend";
      writeAiSettings(db, { ...current, suspended }, revision + 1, now);
      audit(suspended ? "ai.suspended" : "ai.resumed");
      if (suspended) abortRunning();
      else resetConnection();
      return suspended ? "Suspended. Nothing is being sent to the model." : "Resumed.";
    }
    case "cancel": {
      if (!cancelJobs(db, [command.jobId], now)) throw new AiRefusal("That request has already finished.", 409);
      audit("ai.cancelled", { job: command.jobId });
      return "Cancelled.";
    }
    case "cancel_all": {
      const n = cancelJobs(db, db.select({ id: aiJob.id }).from(aiJob).where(inArray(aiJob.status, ["pending", "running"])).all().map((j) => j.id), now);
      if (n) audit("ai.cancelled", { count: n });
      return n ? `${n} cancelled.` : "Nothing was waiting.";
    }
    case "retry": {
      const job = db.select().from(aiJob).where(eq(aiJob.id, command.jobId)).get();
      if (!job || (job.status !== "failed" && job.status !== "cancelled")) throw new AiRefusal("Only a failed or cancelled request can be tried again.", 409);
      if (!(job.kind in TASKS)) throw new AiRefusal("This question is no longer asked.", 409);
      requireFeature(db, job.kind);
      // Built again from the record, so a retry is about the text as it is now.
      if (job.ref) return queued(askAnalysis(db, actor, JSON.parse(job.ref) as Ref, now));
      const target = job.documentId === null ? { crisisRef: job.crisisRef! } : { documentId: job.documentId };
      return queued(enqueue(db, actor, job.kind, target, job.subject, JSON.parse(job.input) as Inputs[AiFeature], now));
    }
    case "analyse.crisis":
      return queued(askCrisis(db, actor, command, now));
    case "analyse.structure": {
      requireFeature(db, "structure");
      const inputs = structureInputs(db, command.documentId);
      if (!inputs.length) throw new AiRefusal("There are no unplaced or doubtful lines to read in a draft under verification.");
      return queued(inputs.reduce((n, input, i) => n + enqueue(db, actor, "structure", { documentId: command.documentId }, `Doubtful lines, part ${i + 1}`, input, now), 0));
    }
    case "analyse.materiality": {
      requireFeature(db, "materiality");
      const row = db.select().from(amendment).where(eq(amendment.id, command.amendmentId)).get();
      const doc = row && verified(db, row.documentId);
      if (!row || !doc) throw new AiRefusal("That amendment does not exist.", 404);
      if (isStale(row, doc)) throw new AiRefusal("The wording it refers to has changed.", 409);
      return queued(enqueue(db, actor, "materiality", { documentId: row.documentId }, `${doc.reference} amendment ${row.number}`, { amendment: sideOf(row) }, now, { amendmentId: row.id }));
    }
    case "analyse.document": {
      requireFeature(db, command.task);
      if (command.task === "doc_crossref" && !command.otherDocumentId) throw new AiRefusal("Choose the document to compare with.");
      const ref: Ref = { kind: command.task, documentId: command.documentId, ...(command.task === "doc_crossref" ? { otherDocumentId: command.otherDocumentId } : {}) };
      return queued(askAnalysis(db, actor, ref, now));
    }
    case "analyse.amendment": {
      requireFeature(db, command.task);
      const row = db.select().from(amendment).where(eq(amendment.id, command.amendmentId)).get();
      if (!row) throw new AiRefusal("That amendment does not exist.", 404);
      // Materiality keeps its own stored form, shown beside the classification.
      if (command.task === "materiality") return executeAi(db, actor, { type: "analyse.materiality", amendmentId: row.id }, now);
      return queued(askAnalysis(db, actor, { kind: command.task, documentId: row.documentId, amendmentId: row.id }, now));
    }
    case "analyse.related": {
      requireFeature(db, "retrieval");
      const open = openProposals(db, command.documentId);
      if (!open || open.rows.length < 2) throw new AiRefusal("Fewer than two open proposals.");
      return queued(enqueue(db, actor, "retrieval", { documentId: command.documentId }, `${open.doc.reference} related proposals`, retrievalInput(open.rows), now));
    }
    case "analyse.compare": {
      const { features } = requireFeature(db, "equivalence", "conflict");
      const doc = verified(db, command.documentId);
      const pairs = candidatePairs(db, command.documentId, retrievedPairs(retrievalFor(db, command.documentId)));
      if (!doc || !pairs.length) throw new AiRefusal("No two open proposals are connected by the text or found close in meaning.");
      let n = 0;
      // Identical proposals need no model.
      const unlike = pairs.filter((p) => !p.same);
      for (const { a, b } of unlike.slice(0, MAX_PAIRS)) {
        const input = { a: sideOf(a), b: sideOf(b) };
        for (const kind of ["equivalence", "conflict"] as const)
          if (features[kind]) n += enqueue(db, actor, kind, { documentId: command.documentId }, `${doc.reference} amendments ${a.number} and ${b.number}`, input, now);
      }
      const left = unlike.length - MAX_PAIRS;
      return queued(n) + (left > 0 ? ` ${left} further pairs were not compared; decline or dispose of some and ask again.` : "");
    }
  }
}

// ---- Reading ----

export type Suggestion<K extends AiFeature = AiFeature> = { jobId: number; status: JobStatus; error: string | null; wait: Wait | null; result: Stored<K> | null };

/** Every answer about one resolution that still matches its present text. */
export function suggestions(db: Db, documentId: number) {
  return db.transaction((tx) => {
    const settings = readAiSettings(tx);
    const jobs = tx.select().from(aiJob).where(eq(aiJob.documentId, documentId)).orderBy(desc(aiJob.id)).all();
    const waits = queueWaits(tx);
    const latest = <K extends AiFeature>(kind: K, input: Inputs[K]): Suggestion<K> | null => {
      const key = cacheKey(kind, input, settings);
      const job = jobs.find((j) => j.cacheKey === key);
      return job ? { jobId: job.id, status: job.status, error: job.error, wait: waits.get(job.id) ?? null, result: job.result ? (JSON.parse(job.result) as Stored<K>) : null } : null;
    };
    const open = openProposals(tx, documentId);
    const related = retrievalFor(tx, documentId);
    return {
      features: settings.features,
      suspended: settings.suspended,
      analysis: analysisOf(tx, documentId),
      structure: structureInputs(tx, documentId).map((input) => ({ lines: input.lines, answer: latest("structure", input) })),
      materiality: (open?.rows ?? []).flatMap((a) => {
        const answer = latest("materiality", { amendment: sideOf(a) });
        return answer ? [{ amendmentId: a.id, answer }] : [];
      }),
      related: related && { jobId: related.id, status: related.status, error: related.error, found: retrievedPairs(related).length },
      pairs: candidatePairs(tx, documentId, retrievedPairs(related)).sort((x, y) => x.a.number - y.a.number || x.b.number - y.b.number).flatMap(({ a, b, similarity, same }) => {
        const input = { a: sideOf(a), b: sideOf(b) };
        const pair = {
          a: a.number,
          b: b.number,
          identical: same,
          /** How close an embedding search put them. A reason to look, not a finding. */
          retrieved: similarity,
          equivalence: latest("equivalence", input),
          conflict: latest("conflict", input),
        };
        return pair.identical || pair.equivalence || pair.conflict || pair.retrieved !== null ? [pair] : [];
      }),
    };
  });
}
export type Suggestions = ReturnType<typeof suggestions>;

/** For Settings: configuration, health and the queue. */
export function aiStatus(db: Db) {
  return db.transaction((tx) => {
    const tally = new Map(tx.select({ status: aiJob.status, n: count() }).from(aiJob).groupBy(aiJob.status).all().map((r) => [r.status, r.n]));
    const jobs = tx.select().from(aiJob).orderBy(desc(aiJob.id)).limit(40).all();
    const waits = queueWaits(tx);
    return {
      settings: readAiSettings(tx),
      health: health(),
      retryAt: heldUntil() > Date.now() ? heldUntil() : null,
      counts: { pending: tally.get("pending") ?? 0, running: tally.get("running") ?? 0, completed: tally.get("completed") ?? 0, failed: tally.get("failed") ?? 0, cancelled: tally.get("cancelled") ?? 0 },
      jobs: jobs.map((j) => ({
        id: j.id,
        kind: j.kind,
        status: j.status,
        subject: j.subject,
        model: j.model,
        priority: j.priority,
        tier: j.kind in TASKS ? routeOf(readAiSettings(tx), j.kind).tier : null,
        progress: j.progress,
        wait: waits.get(j.id) ?? null,
        attempts: j.attempts,
        maxAttempts: MAX_ATTEMPTS,
        error: j.status === "completed" ? null : j.error,
        errorCode: j.status === "completed" ? null : j.errorCode,
        latencyMs: j.latencyMs,
        requestedBy: j.requestedBy,
        createdAt: j.createdAt.getTime(),
      })),
    };
  });
}
export type AiStatus = ReturnType<typeof aiStatus>;
