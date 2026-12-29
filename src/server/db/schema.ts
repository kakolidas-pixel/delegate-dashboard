import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { AI_FEATURE_KEYS } from "../../lib/ai";

const id = () => integer("id").primaryKey({ autoIncrement: true });
const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`);
/** Incremented on every write; concurrent EB actions are checked against it. */
const revision = () => integer("revision").notNull().default(1);

export const committee = sqliteTable("committee", {
  id: id(),
  conference: text("conference").notNull(),
  name: text("name").notNull(),
  abbreviation: text("abbreviation").notNull(),
  status: text("status", { enum: ["not_opened", "open", "suspended", "adjourned"] }).notNull().default("not_opened"),
  /** True for seeded demonstration records. Never treat these as conference data. */
  isDemo: integer("is_demo", { mode: "boolean" }).notNull().default(false),
  /** The session the Board is working in. Null means the latest one. */
  currentSessionId: integer("current_session_id"),
  /** One counter for all committee state: every Board command checks and increments it. */
  revision: revision(),
  createdAt: createdAt(),
});

export const agenda = sqliteTable(
  "agenda",
  {
    id: id(),
    committeeId: integer("committee_id").notNull().references(() => committee.id),
    code: text("code").notNull(),
    title: text("title").notNull(),
    position: integer("position").notNull(),
    revision: revision(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("agenda_committee_code").on(t.committeeId, t.code)],
);

export const session = sqliteTable(
  "session",
  {
    id: id(),
    committeeId: integer("committee_id").notNull().references(() => committee.id),
    agendaId: integer("agenda_id").references(() => agenda.id),
    number: integer("number").notNull(),
    status: text("status", { enum: ["scheduled", "open", "suspended", "adjourned"] }).notNull().default("scheduled"),
    openedAt: integer("opened_at", { mode: "timestamp_ms" }),
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    revision: revision(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("session_committee_number").on(t.committeeId, t.number)],
);

export const delegation = sqliteTable(
  "delegation",
  {
    id: id(),
    committeeId: integer("committee_id").notNull().references(() => committee.id),
    code: text("code").notNull(),
    name: text("name").notNull(),
    fullName: text("full_name").notNull(),
    /** Observers are registered but do not vote and do not count towards quorum. */
    voting: integer("voting", { mode: "boolean" }).notNull().default(true),
    /** Roll call order. Ties are broken by name. */
    position: integer("position").notNull().default(0),
    /** Removed from the roster. The row stays because the record refers to it. */
    removedAt: integer("removed_at", { mode: "timestamp_ms" }),
    /** SHA-256 of the portal access code. Null means no access has been issued. */
    accessCodeHash: text("access_code_hash"),
    accessRevokedAt: integer("access_revoked_at", { mode: "timestamp_ms" }),
    revision: revision(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("delegation_committee_code").on(t.committeeId, t.code),
    uniqueIndex("delegation_access_code").on(t.accessCodeHash),
  ],
);

/** Deliberately has no role or rank column: both Board members have equal authority. */
export const ebUser = sqliteTable("eb_user", {
  id: id(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  disabledAt: integer("disabled_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

export const displayDevice = sqliteTable("display_device", {
  id: id(),
  name: text("name").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

export const authSession = sqliteTable(
  "auth_session",
  {
    tokenHash: text("token_hash").primaryKey(),
    kind: text("kind", { enum: ["eb", "delegate", "display", "rehearsal"] }).notNull(),
    subjectId: integer("subject_id").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [index("auth_session_subject").on(t.kind, t.subjectId)],
);

/** Append-only. Triggers in the migrations reject UPDATE and DELETE. */
export const auditEvent = sqliteTable(
  "audit_event",
  {
    id: id(),
    at: integer("at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
    actorKind: text("actor_kind", { enum: ["eb", "delegate", "display", "system", "anonymous"] }).notNull(),
    actorId: integer("actor_id"),
    actorLabel: text("actor_label").notNull(),
    action: text("action").notNull(),
    subject: text("subject"),
    /** JSON describing the relevant state change. */
    detail: text("detail"),
  },
  (t) => [index("audit_event_at").on(t.at)],
);

export const systemSettings = sqliteTable("system_settings", {
  key: text("key").primaryKey(),
  /** JSON, validated by Zod on the way in and out. */
  value: text("value").notNull(),
  revision: revision(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
});

/** One row per delegation per session. No row means pending. Changes are also written to the audit history. */
export const attendance = sqliteTable(
  "attendance",
  {
    sessionId: integer("session_id").notNull().references(() => session.id),
    delegationId: integer("delegation_id").notNull().references(() => delegation.id),
    status: text("status", { enum: ["pending", "present", "present_voting", "absent"] }).notNull(),
    /** Arrived after the roll call had moved on. */
    late: integer("late", { mode: "boolean" }).notNull().default(false),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.delegationId] })],
);

/** Each agenda keeps its own procedural record: stage, queues, timers, motions and points. */
export const agendaProceedings = sqliteTable("agenda_proceedings", {
  agendaId: integer("agenda_id").primaryKey().references(() => agenda.id),
  state: text("state").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

/**
 * A submitted draft. The columns describing the original file are fixed at
 * submission; triggers in the migrations refuse to change them or delete a row.
 */
export const document = sqliteTable(
  "document",
  {
    id: id(),
    committeeId: integer("committee_id").notNull().references(() => committee.id),
    agendaId: integer("agenda_id").notNull().references(() => agenda.id),
    /** Numbered within its agenda. */
    number: integer("number").notNull(),
    status: text("status", { enum: ["queued", "processing", "review", "approved", "correcting", "failed", "withdrawn"] }).notNull().default("queued"),
    storageKey: text("storage_key").notNull().unique(),
    originalName: text("original_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** Exactly one of these two names the submitter: a Board member or a delegation. */
    uploadedBy: integer("uploaded_by").references(() => ebUser.id),
    submittedBy: integer("submitted_by").references(() => delegation.id),
    uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" }).notNull(),
    pageCount: integer("page_count"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    /** JSON Resolution under verification. Approved text lives in document_version. */
    draft: text("draft"),
    warnings: text("warnings"),
    correctionReason: text("correction_reason"),
    revision: revision(),
  },
  (t) => [uniqueIndex("document_agenda_number").on(t.agendaId, t.number), index("document_status").on(t.status)],
);

/** What was read from the file, as read. Never altered. */
export const documentExtraction = sqliteTable("document_extraction", {
  id: id(),
  documentId: integer("document_id").notNull().references(() => document.id),
  pages: text("pages").notNull(),
  createdAt: createdAt(),
});

/** Approved text. Version 1 is the registered baseline. Never altered or deleted. */
export const documentVersion = sqliteTable(
  "document_version",
  {
    id: id(),
    documentId: integer("document_id").notNull().references(() => document.id),
    number: integer("number").notNull(),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    signatoryCheck: text("signatory_check").notNull(),
    note: text("note"),
    approvedBy: integer("approved_by").notNull().references(() => ebUser.id),
    approvedByName: text("approved_by_name").notNull(),
    approvedAt: integer("approved_at", { mode: "timestamp_ms" }).notNull(),
    /** `verified`: checked against the original. `amended`: the working text after an adopted amendment. */
    kind: text("kind", { enum: ["verified", "amended"] }).notNull().default("verified"),
    amendmentId: integer("amendment_id"),
  },
  (t) => [uniqueIndex("document_version_number").on(t.documentId, t.number)],
);

/** The one amendment submission window a resolution has. The server's deadline is the only one that counts. */
export const amendmentWindow = sqliteTable("amendment_window", {
  documentId: integer("document_id").primaryKey().references(() => document.id),
  openedAt: integer("opened_at", { mode: "timestamp_ms" }).notNull(),
  deadline: integer("deadline", { mode: "timestamp_ms" }).notNull(),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
  revision: revision(),
});

/**
 * A proposal as a delegation sent it. The wording columns are fixed by triggers;
 * only the Board's handling of it (status, order, outcome) may change.
 */
export const amendment = sqliteTable(
  "amendment",
  {
    id: id(),
    documentId: integer("document_id").notNull().references(() => document.id),
    /** Numbered within its resolution, in order of receipt. */
    number: integer("number").notNull(),
    delegationId: integer("delegation_id").notNull().references(() => delegation.id),
    /** The verified version the delegate was reading. */
    baseVersion: integer("base_version").notNull(),
    operation: text("operation", { enum: ["insert", "delete", "replace"] }).notNull(),
    /** Permanent internal clause identifier. */
    targetId: text("target_id").notNull(),
    /** The clause as numbered when submitted, for reading. Never used to find it again. */
    targetPath: text("target_path").notNull(),
    /** Character range within the clause's own wording; both null for a whole clause. */
    rangeStart: integer("range_start"),
    rangeEnd: integer("range_end"),
    /** Where a new clause goes. Null for every other proposal. */
    position: text("position", { enum: ["before", "after", "sub"] }),
    originalText: text("original_text").notNull(),
    proposedText: text("proposed_text").notNull(),
    justification: text("justification").notNull(),
    submittedAt: integer("submitted_at", { mode: "timestamp_ms" }).notNull(),
    /** Chosen by the sender's page, so that a repeated request is one proposal. */
    requestKey: text("request_key").notNull(),
    status: text("status", { enum: ["submitted", "admitted", "declined"] }).notNull().default("submitted"),
    /** Order of consideration among admitted proposals. */
    consideration: integer("consideration"),
    outcome: text("outcome", { enum: ["adopted", "rejected", "withdrawn"] }),
    /** The Board's ruling, needed before a vote. A model's suggestion never fills this. */
    classification: text("classification", { enum: ["technical", "substantive"] }),
    classifiedBy: text("classified_by"),
    /** The amendment this one is considered with. The submission itself is unchanged. */
    consolidatedInto: integer("consolidated_into"),
    /** Wording the Board set for a consolidated proposal, if it differs from what was submitted. */
    consolidatedText: text("consolidated_text"),
    /** JSON captured when voting opened; never recalculated. */
    vote: text("vote"),
    /** JSON: how it was decided. */
    tally: text("tally"),
    decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
    decidedBy: text("decided_by"),
    adoptedVersion: integer("adopted_version"),
    /** The top-level operative clause it changed, if it was adopted and changed one. */
    affectedClauseId: text("affected_clause_id"),
    revision: revision(),
  },
  (t) => [
    uniqueIndex("amendment_document_number").on(t.documentId, t.number),
    uniqueIndex("amendment_request").on(t.delegationId, t.requestKey),
  ],
);

/** Relationships the Board has recorded between proposals. Dissolved, never deleted. */
export const amendmentGroup = sqliteTable("amendment_group", {
  id: id(),
  documentId: integer("document_id").notNull().references(() => document.id),
  relation: text("relation", { enum: ["identical", "equivalent", "conflicting", "complementary", "unrelated"] }).notNull(),
  /** JSON array of amendment ids. */
  members: text("members").notNull(),
  note: text("note").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  dissolvedAt: integer("dissolved_at", { mode: "timestamp_ms" }),
  dissolvedBy: text("dissolved_by"),
});

/** What has happened to a resolution as a whole: the integrity rule, and its final text. */
export const resolutionState = sqliteTable("resolution_state", {
  documentId: integer("document_id").primaryKey().references(() => document.id),
  triggeredAt: integer("triggered_at", { mode: "timestamp_ms" }),
  scrappedAt: integer("scrapped_at", { mode: "timestamp_ms" }),
  scrappedBy: text("scrapped_by"),
  /** JSON figures as they stood when the Board declared it scrapped. */
  scrappedCounts: text("scrapped_counts"),
  finalVersion: integer("final_version"),
  finalisedAt: integer("finalised_at", { mode: "timestamp_ms" }),
  /** What became of the resolution. Set once. */
  disposition: text("disposition", { enum: ["adopted", "rejected", "withdrawn", "scrapped"] }),
  disposedAt: integer("disposed_at", { mode: "timestamp_ms" }),
  disposedBy: text("disposed_by"),
  revision: revision(),
});

/**
 * One vote of any kind. The electorate is fixed when it opens; a confirmed or
 * cancelled vote never changes again (triggers).
 */
export const vote = sqliteTable(
  "vote",
  {
    id: id(),
    category: text("category", { enum: ["procedural", "amendment", "resolution"] }).notNull(),
    /** The motion, amendment or document identifier. */
    subjectRef: text("subject_ref").notNull(),
    question: text("question").notNull(),
    sessionId: integer("session_id").notNull().references(() => session.id),
    method: text("method", { enum: ["physical_aggregate", "physical_individual", "digital", "consensus"] }).notNull(),
    visibility: text("visibility", { enum: ["secret", "board", "public"] }).notNull().default("board"),
    /** JSON Electorate: who was eligible, and what was needed. */
    electorate: text("electorate").notNull(),
    status: text("status", { enum: ["open", "closed", "confirmed", "cancelled"] }).notNull().default("open"),
    /** JSON VoteTally, once closed. Always null for consensus. */
    tally: text("tally"),
    passed: integer("passed", { mode: "boolean" }),
    quorateAtClose: integer("quorate_at_close", { mode: "boolean" }),
    openedBy: text("opened_by").notNull(),
    openedAt: integer("opened_at", { mode: "timestamp_ms" }).notNull(),
    closedBy: text("closed_by"),
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    confirmedBy: text("confirmed_by"),
    confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
    revision: revision(),
  },
  (t) => [index("vote_subject").on(t.category, t.subjectRef)],
);

/** One per delegation per vote: the key is what prevents a second ballot. */
export const voteBallot = sqliteTable(
  "vote_ballot",
  {
    voteId: integer("vote_id").notNull().references(() => vote.id),
    delegationId: integer("delegation_id").notNull().references(() => delegation.id),
    choice: text("choice", { enum: ["for", "against", "abstain", "invalid"] }).notNull(),
    source: text("source", { enum: ["digital", "recorded"] }).notNull(),
    castAt: integer("cast_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.voteId, t.delegationId] })],
);

/**
 * Optional assistance from the local model, one row per request. Nothing in the
 * committee record depends on this table: it holds advice and the queue for it.
 */
export const aiJob = sqliteTable(
  "ai_job",
  {
    id: id(),
    kind: text("kind", { enum: AI_FEATURE_KEYS }).notNull(),
    status: text("status", { enum: ["pending", "running", "completed", "failed", "cancelled"] }).notNull().default("pending"),
    /** Hash of everything that decides the answer: task, prompt version, models and input. */
    cacheKey: text("cache_key").notNull(),
    /** The resolution asked about. Null for a crisis request, which names its subject in `crisisRef`. */
    documentId: integer("document_id").references(() => document.id),
    /** A crisis case or submission. Null otherwise. */
    crisisRef: text("crisis_ref"),
    /** The proposal asked about, so that the one before the committee goes first. */
    amendmentId: integer("amendment_id"),
    /** Lower is sooner. */
    priority: integer("priority").notNull().default(2),
    /** JSON saying what to rebuild the request from, to tell whether the source has changed. */
    ref: text("ref"),
    /** "2 of 5" while a long document is being read in pieces. */
    progress: text("progress"),
    /** What the request is about, in the Board's words. */
    subject: text("subject").notNull(),
    input: text("input").notNull(),
    model: text("model").notNull(),
    result: text("result"),
    error: text("error"),
    errorCode: text("error_code"),
    attempts: integer("attempts").notNull().default(0),
    requestedBy: text("requested_by").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    notBefore: integer("not_before", { mode: "timestamp_ms" }),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    latencyMs: integer("latency_ms"),
  },
  (t) => [
    /** One live request per question. */
    uniqueIndex("ai_job_live").on(t.cacheKey).where(sql`status in ('pending', 'running')`),
    index("ai_job_status").on(t.status),
    index("ai_job_key").on(t.cacheKey),
  ],
);

/**
 * One answer to one request to the model, so that unchanged pieces of a long
 * document are not read again. Keyed by the model, the settings and the exact
 * text sent; disposable.
 */
export const aiCall = sqliteTable("ai_call", {
  key: text("key").primaryKey(),
  result: text("result").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});
