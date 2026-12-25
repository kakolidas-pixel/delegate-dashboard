/**
 * Local AI assistance for the collation desk. Requests are built from the record;
 * an answer is shown only while what it was about is unchanged. Nothing here
 * writes to a submission, a file, a draft or the world.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import type { JobStatus } from "../../lib/ai";
import { isAdjudicable, NO_CONSEQUENCE, OUTCOMES, PROGRESS, type Outcome, type Progress } from "../../lib/crisis/adjudication";
import { TYPE_LABELS, type DocumentView } from "../../lib/crisis/documents";
import { plainText } from "../../lib/crisis/richtext";
import { isHeld } from "../../lib/crisis/types";
import { CRISIS_KINDS, CRISIS_MAX_TOKENS, type CrisisInputs, type CrisisKind, type Submission } from "../ai/crisis-tasks";
import { AiRefusal, enqueue, requireFeature } from "../ai/enqueue";
import { readAiSettings } from "../ai/settings";
import { cacheKey, type Stored } from "../ai/tasks";
import type { Db } from "../db/client";
import { crisisCase, crisisCaseDocument, crisisDocumentLink, crisisEntity } from "../db/crisis-schema";
import { aiJob } from "../db/schema";
import type { Actor } from "../proceedings";
import type { Reader } from "./changes";
import { documentsOf, documentView } from "./documents";
import { editorPage } from "./editor";

const MAX_SUBMISSIONS = 20;
const MAX_RECORD = 12;

type Read = { instanceId: number; views: Map<string, DocumentView>; contextTokens: number };
type Built<K extends CrisisKind> = { input: CrisisInputs[K]; refs: Record<number, string>; records?: Record<number, string> };

const versionOf = (view: DocumentView) => view.versions.find((v) => v.number === view.submittedVersion)!;

function read(db: Reader, instanceId: number): Read {
  const views = new Map(
    documentsOf(db, instanceId).flatMap((row) => {
      const view = isAdjudicable(row.type) ? documentView(db, row, null) : null;
      return view?.submittedVersion ? [[row.id, view] as const] : [];
    }),
  );
  return { instanceId, views, contextTokens: readAiSettings(db).contextTokens };
}

/**
 * Submissions can be far longer than a small model reads. Each gets an equal share
 * of the room, and is marked where it was cut, rather than being silently dropped.
 */
function sheaf(all: Read, ids: string[], kind: CrisisKind, others = 0): { submissions: Submission[]; refs: Record<number, string> } {
  const views = ids.slice(0, MAX_SUBMISSIONS).flatMap((id) => all.views.get(id) ?? []);
  const room = (all.contextTokens - CRISIS_MAX_TOKENS[kind] - 500) * 3 - others;
  const share = Math.max(200, Math.floor(room / Math.max(1, views.length)) - 200);
  const refs: Record<number, string> = {};
  const submissions = views.map((view, i) => {
    const v = versionOf(view);
    const text = plainText(v.body);
    refs[i + 1] = view.id;
    return { n: i + 1, type: TYPE_LABELS[view.type], from: view.author, title: v.title, text: text.slice(0, share), cut: text.length > share };
  });
  return { submissions, refs };
}

const members = (db: Reader, instanceId: number, caseId: string) =>
  db.select().from(crisisCaseDocument).where(and(eq(crisisCaseDocument.instanceId, instanceId), eq(crisisCaseDocument.caseId, caseId))).all().map((m) => m.documentId);

function decision(db: Reader, instanceId: number, caseId: string) {
  const row = db.select().from(crisisCase).where(and(eq(crisisCase.instanceId, instanceId), eq(crisisCase.id, caseId))).get();
  if (!row?.adjudicationId) return null;
  const entity = db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), eq(crisisEntity.id, row.adjudicationId), isNull(crisisEntity.retiredAt))).get();
  return entity ? (JSON.parse(entity.data) as { outcome: Outcome; progress: Progress; notes: string }) : null;
}

/** What has already happened or been said, newest first. Held developments have not happened. */
function recordOf(db: Reader, instanceId: number) {
  return db
    .select()
    .from(crisisEntity)
    .where(and(eq(crisisEntity.instanceId, instanceId), isNull(crisisEntity.retiredAt)))
    .all()
    .flatMap((e) => {
      const d = JSON.parse(e.data) as { title?: string; body?: string; notes?: string; datedAt?: number };
      if (e.kind !== "publication" && e.kind !== "adjudication" && !(e.kind === "development" && !isHeld(d))) return [];
      return [{ id: e.id, title: d.title ?? "", text: (d.body ?? d.notes ?? "").slice(0, 300), at: d.datedAt ?? 0 }];
    })
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
    .slice(0, MAX_RECORD);
}

type CaseKind = Extract<CrisisKind, "crisis_summary" | "crisis_contradiction" | "crisis_continuity" | "crisis_consequences">;

/** The question about one file, or null where there is not enough to ask it about. */
function forCase<K extends CaseKind>(db: Reader, all: Read, kind: K, caseId: string): Built<K> | null {
  const own = members(db, all.instanceId, caseId);
  if (!own.length) return null;
  const built = <T extends CaseKind>(b: Built<T>) => b as unknown as Built<K>;
  switch (kind as CaseKind) {
    case "crisis_summary": {
      const { submissions, refs } = sheaf(all, own, "crisis_summary");
      return built<"crisis_summary">({ input: { submissions }, refs });
    }
    case "crisis_contradiction": {
      const linked = db.select().from(crisisDocumentLink).where(eq(crisisDocumentLink.instanceId, all.instanceId)).all().flatMap((l) => (own.includes(l.fromId) ? [l.toId] : own.includes(l.toId) ? [l.fromId] : []));
      const ids = [...new Set([...own, ...linked])];
      if (ids.length < 2) return null;
      const { submissions, refs } = sheaf(all, ids, "crisis_contradiction");
      return built<"crisis_contradiction">({ input: { submissions }, refs });
    }
    case "crisis_continuity": {
      const found = recordOf(db, all.instanceId);
      if (!found.length) return null;
      const record = found.map((x, i) => ({ r: i + 1, title: x.title, text: x.text }));
      const { submissions, refs } = sheaf(all, own, "crisis_continuity", JSON.stringify(record).length);
      return built<"crisis_continuity">({ input: { submissions, record }, refs, records: Object.fromEntries(found.map((x, i) => [i + 1, x.title])) });
    }
    case "crisis_consequences": {
      const d = decision(db, all.instanceId, caseId);
      if (d && NO_CONSEQUENCE.includes(d.outcome)) return null;
      const summary = d && { outcome: OUTCOMES[d.outcome], progress: PROGRESS[d.progress], account: d.notes.slice(0, 1000) };
      const { submissions, refs } = sheaf(all, own, "crisis_consequences", JSON.stringify(summary).length);
      return built<"crisis_consequences">({ input: { submissions, decision: summary }, refs });
    }
  }
}

function forGrouping(db: Reader, all: Read): Built<"crisis_grouping"> | null {
  const filed = new Set(db.select().from(crisisCaseDocument).where(eq(crisisCaseDocument.instanceId, all.instanceId)).all().map((m) => m.documentId));
  const loose = [...all.views.values()].filter((v) => !filed.has(v.id) && v.status !== "withdrawn").map((v) => v.id);
  if (loose.length < 2) return null;
  const { submissions, refs } = sheaf(all, loose, "crisis_grouping");
  return { input: { submissions }, refs };
}

function forResponse(db: Reader, all: Read, documentId: string): Built<"crisis_response"> | null {
  const view = all.views.get(documentId);
  if (!view || view.type !== "communique" || view.status === "withdrawn") return null;
  const v = versionOf(view);
  const actor = v.actorIds.length
    ? db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, all.instanceId), eq(crisisEntity.id, v.actorIds[0]!))).get()
    : undefined;
  // The directory entry's public description only. The Board's note is not sent.
  const found = actor ? (JSON.parse(actor.data) as { name: string; body: string }) : null;
  const { submissions, refs } = sheaf(all, [documentId], "crisis_response");
  return { input: { communique: submissions[0]!, replyFrom: found?.name ?? v.addressee, about: (found?.body ?? "").slice(0, 600) }, refs };
}

export type CrisisAsk = { task: CrisisKind; caseId?: string; documentId?: string };

export function askCrisis(db: Db, actor: Actor, ask: CrisisAsk, now: Date): number {
  requireFeature(db, ask.task);
  const instanceId = editorPage(db).instanceId;
  if (!instanceId) throw new AiRefusal("No crisis has been activated.", 409);
  const all = read(db, instanceId);
  const nothing = () => new AiRefusal("There is not enough in the record to ask that about.", 409);
  if (ask.task === "crisis_grouping") {
    const built = forGrouping(db, all) ?? raise(nothing());
    return enqueue(db, actor, ask.task, { crisisRef: `instance:${instanceId}` }, "Grouping unfiled submissions", built.input, now);
  }
  if (ask.task === "crisis_response") {
    const built = (ask.documentId && forResponse(db, all, ask.documentId)) || raise(nothing());
    return enqueue(db, actor, ask.task, { crisisRef: ask.documentId! }, `Reply to “${built.input.communique.title}”`, built.input, now);
  }
  const file = ask.caseId ? db.select().from(crisisCase).where(and(eq(crisisCase.instanceId, instanceId), eq(crisisCase.id, ask.caseId))).get() : undefined;
  if (!file) throw new AiRefusal("That file does not exist.", 404);
  const built = forCase(db, all, ask.task, file.id) ?? raise(nothing());
  return enqueue(db, actor, ask.task, { crisisRef: file.id }, file.title, built.input, now);
}
function raise(error: Error): never {
  throw error;
}

export type CrisisAnswer<K extends CrisisKind = CrisisKind> = {
  status: JobStatus;
  error: string | null;
  jobId: number;
  result: Stored<K> | null;
  /** Number in the answer to submission identifier. */
  refs: Record<number, string>;
  records: Record<number, string>;
  /** Submissions of which only the opening was read. */
  cut: string[];
} | null;

function latest<K extends CrisisKind>(db: Reader, kind: K, ref: string, built: Built<K> | null): CrisisAnswer<K> {
  if (!built) return null;
  const key = cacheKey(kind, built.input, readAiSettings(db));
  const job = db.select().from(aiJob).where(and(eq(aiJob.cacheKey, key), eq(aiJob.crisisRef, ref))).orderBy(desc(aiJob.id)).limit(1).get();
  if (!job) return null;
  const input = built.input as { submissions?: Submission[]; communique?: Submission };
  return {
    status: job.status,
    error: job.status === "completed" ? null : job.error,
    jobId: job.id,
    result: job.result ? (JSON.parse(job.result) as Stored<K>) : null,
    refs: built.refs,
    records: built.records ?? {},
    cut: (input.submissions ?? (input.communique ? [input.communique] : [])).filter((s) => s.cut).map((s) => s.title),
  };
}

/** The answers that still match the record, for the open file. */
export function crisisSuggestions(db: Db, caseId: string | null) {
  const instanceId = editorPage(db).instanceId;
  const settings = readAiSettings(db);
  const base = { suspended: settings.suspended, features: Object.fromEntries(CRISIS_KINDS.map((k) => [k, settings.features[k]])) as Record<CrisisKind, boolean> };
  if (!instanceId) return { ...base, grouping: null, summary: null, contradiction: null, continuity: null, consequences: null, responses: {} as Record<string, CrisisAnswer<"crisis_response">> };
  return db.transaction((tx) => {
    const all = read(tx, instanceId);
    const about = <K extends CaseKind>(kind: K) => (caseId ? latest(tx, kind, caseId, forCase(tx, all, kind, caseId)) : null);
    return {
      ...base,
      grouping: latest(tx, "crisis_grouping", `instance:${instanceId}`, forGrouping(tx, all)),
      summary: about("crisis_summary"),
      contradiction: about("crisis_contradiction"),
      continuity: about("crisis_continuity"),
      consequences: about("crisis_consequences"),
      responses: Object.fromEntries(
        (caseId ? members(tx, instanceId, caseId) : []).flatMap((id) => {
          const answer = latest(tx, "crisis_response", id, forResponse(tx, all, id));
          return answer ? [[id, answer] as const] : [];
        }),
      ) as Record<string, CrisisAnswer<"crisis_response">>,
    };
  });
}
export type CrisisSuggestions = ReturnType<typeof crisisSuggestions>;
