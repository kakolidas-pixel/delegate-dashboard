/**
 * Analysis of resolutions and amendments. Each request is rebuilt from the
 * record by `build`, both to ask it and to tell whether the text it was about
 * is still the text. Nothing here writes to a document or an amendment.
 */
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { AUTOMATIC, PRIORITY, routeOf, TASKS, type AiFeature, type AiSettings, type JobStatus, type Wait } from "../../lib/ai";
import { describe, stripClause, wholeText } from "../../lib/amendment";
import { changeMarkers, describeMarkers } from "../../lib/legislation/analysis";
import { applyChange, findIn } from "../../lib/legislation/apply";
import { checkForm, type Check } from "../../lib/resolution/checks";
import { clauseBlocks, type Item } from "../../lib/resolution/segment";
import { Resolution } from "../../lib/resolution/types";
import type { Db } from "../db/client";
import { agenda, aiJob, amendment, committee, document, documentVersion } from "../db/schema";
import { changeOf, isStale, listOf, verified, type AmendmentRow } from "../portal/amendments";
import type { Actor } from "../proceedings";
import { AiRefusal, enqueue } from "./enqueue";
import { queueWaits } from "./estimate";
import { readAiSettings } from "./settings";
import { cacheKey, type Inputs, type Side, type Stored } from "./tasks";

type Reader = Pick<Db, "select">;

export const DOCUMENT_TASKS = ["doc_summary", "doc_checks", "doc_contradictions", "doc_redundancy", "doc_ambiguity", "doc_crossref"] as const;
export const AMENDMENT_TASKS = ["amendment_summary", "amendment_implications", "amendment_consistency", "materiality"] as const;
export type DocumentTask = (typeof DOCUMENT_TASKS)[number];
export type AmendmentTask = (typeof AMENDMENT_TASKS)[number];
/** Stored with a job. Key order is fixed so that equal references read equal. */
export type Ref = { kind: DocumentTask | AmendmentTask; documentId: number; amendmentId?: number; otherDocumentId?: number };

const AUTOMATIC_ACTOR: Actor = { id: 0, name: "Automatic" };

export const sideOf = (a: AmendmentRow): Side => ({
  operation: a.operation,
  target: describe(a),
  original: a.originalText,
  proposed: changeOf(a).proposedText,
});

type Source = { documentId: number; version: number | "draft"; reference: string; resolution: Resolution };

/** The text a screen is showing: the draft under verification or correction, or the working text. */
export function sourceOf(db: Reader, documentId: number): Source | null {
  const row = db.select().from(document).where(eq(document.id, documentId)).get();
  if (!row) return null;
  const code = db.select().from(agenda).where(eq(agenda.id, row.agendaId)).get()!.code;
  const reference = `${db.select().from(committee).get()!.abbreviation}/${code}/${row.number}`;
  if (row.status === "review" || row.status === "correcting") return row.draft ? { documentId, version: "draft", reference, resolution: Resolution.parse(JSON.parse(row.draft)) } : null;
  if (row.status !== "approved") return null;
  const latest = db.select().from(documentVersion).where(eq(documentVersion.documentId, documentId)).orderBy(desc(documentVersion.number)).limit(1).get()!;
  return { documentId, version: latest.number, reference, resolution: Resolution.parse(JSON.parse(latest.content)) };
}

const COMMON_WORDS = new Set(["states", "member", "member", "nations", "united", "shall", "should", "their", "which", "other", "these", "those", "within", "including", "committee", "general", "assembly", "international", "further", "calls", "decides", "urges", "requests", "encourages", "invites", "recommends"]);
const terms = (text: string) => new Set((text.toLowerCase().match(/[\p{L}]{5,}/gu) ?? []).filter((w) => !COMMON_WORDS.has(w)));

/** Clauses that share at least two distinctive words with the amended wording: the ones worth a targeted check. */
export function relatedBlocks(blocks: Item[][], wording: string, skipRef: string | null) {
  const wanted = terms(wording);
  const others = blocks.filter((b) => !skipRef || b[0]!.ref !== skipRef);
  const related = others.filter((block) => {
    const have = terms(block.map((i) => i.text).join(" "));
    return [...wanted].filter((w) => have.has(w)).length >= 2;
  });
  return { related, of: others.length };
}

export type Built = { input: Inputs[AiFeature]; identity: unknown; subject: string; names: Record<string, string> };

/** One pass over the record reads each resolution once, however many questions it asks about it. */
export type Memo = Map<string, unknown>;
function once<T>(memo: Memo, key: string, make: () => T): T {
  if (!memo.has(key)) memo.set(key, make());
  return memo.get(key) as T;
}

export function build(db: Reader, ref: Ref, memo: Memo = new Map()): Built | null {
  const source_ = (id: number) => once(memo, `source:${id}`, () => sourceOf(db, id));
  if (!ref.amendmentId) {
    const source = source_(ref.documentId);
    if (!source || !source.resolution.operative.length) return null;
    const { blocks, names } = clauseBlocks(source.resolution);
    const input = { title: source.resolution.title, blocks };
    const identity = { document: ref.documentId, version: source.version };
    const subject = `${source.reference}: ${TASKS[ref.kind].label.replace("Resolution: ", "")}`;
    if (ref.kind !== "doc_crossref") return { input, identity, subject, names };
    const other = ref.otherDocumentId && ref.otherDocumentId !== ref.documentId ? source_(ref.otherDocumentId) : null;
    if (!other) return null;
    const theirs = clauseBlocks(other.resolution);
    return {
      input: { ...input, other: { title: other.resolution.title, blocks: theirs.blocks.map((b) => b.map((i) => ({ ...i, ref: `X${i.ref}` }))) } },
      identity: { ...identity, against: { document: other.documentId, version: other.version } },
      subject: `${source.reference} against ${other.reference}`,
      names: { ...names, ...Object.fromEntries(Object.entries(theirs.names).map(([k, v]) => [`X${k}`, `${other.reference}, ${v.toLowerCase()}`])) },
    };
  }

  const doc = once(memo, `verified:${ref.documentId}`, () => verified(db, ref.documentId));
  const row = once(memo, `amendment:${ref.amendmentId}`, () => db.select().from(amendment).where(eq(amendment.id, ref.amendmentId!)).get());
  if (!doc || !row || row.documentId !== doc.id || isStale(row, doc)) return null;
  const identity = { document: doc.id, amendment: row.id };
  const subject = `${doc.reference} amendment ${row.number}: ${TASKS[ref.kind].label.replace("Amendment: ", "")}`;
  const side = sideOf(row);
  const of = (input: Inputs[AiFeature], names: Record<string, string> = {}): Built => ({ input, identity, subject, names });
  if (ref.kind === "amendment_summary" || ref.kind === "materiality") return of({ amendment: side });

  const applied = applyChange(doc.resolution, changeOf(row));
  if ("error" in applied) return null;
  const target = findIn(doc.resolution, row.targetId)!;
  const clause = wholeText(stripClause(target.clause));
  const changed = applied.insertedId ?? row.targetId;
  const now = findIn(applied.resolution, changed);
  const after = now ? wholeText(stripClause(now.clause)) : "(the clause is deleted)";
  if (ref.kind === "amendment_implications")
    return of({ amendment: side, before: row.position ? "" : clause, after, changedWords: describeMarkers(changeMarkers(changeOf(row))) || "none" });
  // Deleting a clause leaves no wording to set against the others.
  if (!now) return null;
  const { blocks, names } = clauseBlocks(applied.resolution);
  const top = applied.resolution[now.section].findIndex((c) => c.id === now.top.id);
  const { related, of: total } = relatedBlocks(blocks, after, `${now.section === "preamble" ? "P" : "O"}${top + 1}`);
  if (!related.length) return null;
  return of({ after, blocks: related, of: total }, names);
}

/** Puts one analysis in the queue. */
export function askAnalysis(db: Db, actor: Actor, ref: Ref, now: Date, automatic = false, memo?: Memo): number {
  const built = build(db, ref, memo);
  if (!built) {
    if (automatic) return 0;
    throw new AiRefusal(
      ref.kind === "amendment_consistency"
        ? "No other clause shares terms with the amended wording, or the amendment cannot be applied to the present text."
        : "There is no present text to ask that about.",
      409,
    );
  }
  const background = automatic && routeOf(readAiSettings(db), ref.kind).tier === "complex";
  return enqueue(db, actor, ref.kind, { documentId: ref.documentId }, built.subject, built.input as never, now, {
    ref,
    identity: built.identity,
    amendmentId: ref.amendmentId,
    automatic,
    priority: automatic ? (background ? PRIORITY.background : PRIORITY.routine) : PRIORITY.requested,
  });
}

/**
 * When the routine check of a resolution reports ambiguity, or is unsure of a
 * finding, queues the matching deeper question, behind everything else. Only
 * for tasks switched on. The complex model reads the clauses themselves, never
 * the routine model's answer, so it is not steered by it.
 */
export function escalate(db: Db, ref: Ref, result: unknown, now = new Date()) {
  const settings = readAiSettings(db);
  if (settings.suspended || !settings.escalate || ref.kind !== "doc_checks") return 0;
  const { flags } = result as Stored<"doc_checks">;
  const deeper: DocumentTask[] = [];
  if (flags.some((f) => f.category === "ambiguity")) deeper.push("doc_ambiguity");
  if (flags.some((f) => f.confidence === "low")) deeper.push("doc_contradictions");
  return deeper
    .filter((kind) => settings.features[kind])
    .reduce((n, kind) => n + askAnalysis(db, AUTOMATIC_ACTOR, { kind, documentId: ref.documentId }, now, true), 0);
}

/**
 * Queues what is done without being asked: a summary and checks for each
 * resolution on the desk, and a summary, implications and a targeted
 * consistency check for each open amendment. It repeats nothing, so it is safe
 * to run often, and it never blocks the submission that gave it work.
 */
export function autoEnqueue(db: Db, now = new Date()) {
  const settings = readAiSettings(db);
  const on = AUTOMATIC.filter((k) => settings.features[k]) as (DocumentTask | AmendmentTask)[];
  if (settings.suspended || !settings.automatic || !on.length) return 0;
  const documents = db
    .select({ id: document.id, revision: document.revision, status: document.status })
    .from(document)
    .where(inArray(document.status, ["review", "approved", "correcting"]))
    .orderBy(asc(document.id))
    .all();
  const open = db
    .select({ id: amendment.id, documentId: amendment.documentId, status: amendment.status, text: amendment.consolidatedText })
    .from(amendment)
    .where(and(isNull(amendment.outcome), isNull(amendment.consolidatedInto), ne(amendment.status, "declined")))
    .orderBy(asc(amendment.id))
    .all();
  const versions = db.select({ id: documentVersion.id }).from(documentVersion).orderBy(desc(documentVersion.id)).limit(1).get();
  // Nothing that could change a question has changed since the last pass.
  const seen = JSON.stringify([settings.revision, documents, open, versions]);
  if (swept.get(db) === seen) return 0;

  let queued = 0;
  const memo: Memo = new Map();
  // Amendments first: their summaries are wanted sooner than a resolution's.
  for (const { id } of documents)
    for (const a of open.filter((a) => a.documentId === id))
      for (const kind of on.filter((k) => k.startsWith("amendment_"))) queued += askAnalysis(db, AUTOMATIC_ACTOR, { kind, documentId: id, amendmentId: a.id }, now, true, memo);
  for (const { id } of documents) for (const kind of on.filter((k) => k.startsWith("doc_"))) queued += askAnalysis(db, AUTOMATIC_ACTOR, { kind, documentId: id }, now, true, memo);
  swept.set(db, seen);
  return queued;
}
const swept = new WeakMap<Db, string>();

// ---- Reading ----

export type Answer<K extends AiFeature = AiFeature> = { jobId: number; status: JobStatus; error: string | null; progress: string | null; wait: Wait | null; result: Stored<K> | null };
export type Analysis = {
  kind: DocumentTask | AmendmentTask;
  label: string;
  tier: "routine" | "complex";
  /** Switched on in Settings. An answer already given is shown either way. */
  enabled: boolean;
  /** Only an answer about the text as it now is. */
  answer: Answer | null;
  /** There is an answer to an earlier form of the text, and none to this one. */
  outdated: boolean;
  names: Record<string, string>;
  /** Related clauses checked, out of how many others, for a targeted check. */
  coverage?: { checked: number; of: number };
  otherDocumentId?: number;
};

function analysisFor(db: Reader, settings: AiSettings, ref: Ref, jobs: (typeof aiJob.$inferSelect)[], memo: Memo): Analysis | null {
  const waits = once(memo, "waits", () => queueWaits(db));
  const enabled = settings.features[ref.kind];
  const own = jobs.filter((j) => j.ref === JSON.stringify(ref));
  if (!enabled && !own.length) return null;
  const built = build(db, ref, memo);
  if (!built) return null;
  const key = cacheKey(ref.kind, built.input, settings, built.identity);
  const job = own.find((j) => j.cacheKey === key);
  const input = built.input as unknown as Partial<Inputs["amendment_consistency"]>;
  return {
    kind: ref.kind,
    label: TASKS[ref.kind].label,
    tier: routeOf(settings, ref.kind).tier,
    enabled,
    answer: job ? { jobId: job.id, status: job.status, error: job.error, progress: job.progress, wait: waits.get(job.id) ?? null, result: job.result ? (JSON.parse(job.result) as Stored) : null } : null,
    outdated: !job && own.some((j) => j.result),
    names: built.names,
    coverage: ref.kind === "amendment_consistency" ? { checked: input.blocks!.length, of: input.of! } : undefined,
    otherDocumentId: ref.otherDocumentId,
  };
}

/** Rule checks first, then whatever the model has answered so far. Never waits. */
export function analysisOf(db: Reader, documentId: number) {
  const settings = readAiSettings(db);
  const memo: Memo = new Map();
  const jobs = db.select().from(aiJob).where(eq(aiJob.documentId, documentId)).orderBy(desc(aiJob.id)).all();
  const present = (list: (Analysis | null)[]) => list.filter((a): a is Analysis => !!a);
  const source = sourceOf(db, documentId);
  const checks: Check[] = source ? checkForm(source.resolution) : [];
  const compared = [...new Set(jobs.flatMap((j) => (j.kind === "doc_crossref" && j.ref ? [(JSON.parse(j.ref) as Ref).otherDocumentId!] : [])))];
  const others = db
    .select({ id: document.id })
    .from(document)
    .where(and(ne(document.id, documentId), inArray(document.status, ["review", "approved", "correcting"])))
    .orderBy(asc(document.id))
    .all()
    .flatMap(({ id }) => {
      const other = sourceOf(db, id);
      return other ? [{ id, label: `${other.reference}: ${other.resolution.title}` }] : [];
    });
  const doc = verified(db, documentId);
  return {
    checks,
    others,
    document: present([
      ...DOCUMENT_TASKS.filter((k) => k !== "doc_crossref").map((kind) => analysisFor(db, settings, { kind, documentId }, jobs, memo)),
      ...compared.map((otherDocumentId) => analysisFor(db, settings, { kind: "doc_crossref", documentId, otherDocumentId }, jobs, memo)),
    ]),
    crossref: settings.features.doc_crossref,
    amendments: (doc ? listOf(db, documentId) : [])
      .filter((a) => !a.outcome && a.consolidatedInto === null && !isStale(a, doc!))
      .map((a) => ({ amendmentId: a.id, items: present(AMENDMENT_TASKS.filter((k) => k !== "materiality").map((kind) => analysisFor(db, settings, { kind, documentId, amendmentId: a.id }, jobs, memo))) })),
  };
}
export type DocumentAnalysis = ReturnType<typeof analysisOf>;
