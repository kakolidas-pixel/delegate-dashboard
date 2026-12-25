/**
 * The crisis extension. Scenario tables are configuration; instance tables are
 * live authoritative state. Every live row carries its instance, and references
 * between live rows are composite, so one instance can never point into another.
 * Times are milliseconds since the epoch.
 */
import { sql } from "drizzle-orm";
import { foreignKey, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { CHANNELS, CHANGE_OPS, DOCUMENT_TYPES, INTERNET, KINDS } from "../../lib/crisis/types";
import { delegation, ebUser } from "./schema";
import { LINK_RELATIONS, OUTCOME_KEYS, PROGRESS_KEYS } from "../../lib/crisis/adjudication";
import { TRIGGER_KEYS } from "../../lib/crisis/publication";

export const crisisScenario = sqliteTable("crisis_scenario", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
  /** General settings, as JSON (`ScenarioConfig`). */
  config: text("config").notNull().default("{}"),
  /** The Board's narrative planning, as JSON (`Narrative`). Never part of the world. */
  narrative: text("narrative").notNull().default("{}"),
});

export const crisisScenarioItem = sqliteTable(
  "crisis_scenario_item",
  {
    scenarioId: text("scenario_id").notNull().references(() => crisisScenario.id),
    /** Persistent: the object made from this item in any instance keeps the same identifier. */
    id: text("id").notNull(),
    kind: text("kind", { enum: KINDS }).notNull(),
    delegationId: integer("delegation_id").references(() => delegation.id),
    data: text("data").notNull(),
    disclosure: text("disclosure").notNull().default("[]"),
  },
  (t) => [primaryKey({ columns: [t.scenarioId, t.id] })],
);

/** A file prepared for a scenario. The bytes are on disk, written once; activation copies them into the instance. */
export const crisisScenarioAsset = sqliteTable(
  "crisis_scenario_asset",
  {
    scenarioId: text("scenario_id").notNull().references(() => crisisScenario.id),
    id: text("id").notNull(),
    name: text("name").notNull(),
    mime: text("mime", { enum: ["application/pdf", "image/png", "image/jpeg"] }).notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    addedBy: text("added_by").notNull(),
    addedAt: integer("added_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.scenarioId, t.id] })],
);

export const crisisInstance = sqliteTable(
  "crisis_instance",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scenarioId: text("scenario_id").notNull().references(() => crisisScenario.id),
    mode: text("mode", { enum: ["live", "rehearsal"] }).notNull(),
    title: text("title").notNull(),
    status: text("status", { enum: ["active", "suspended", "concluded"] }).notNull().default("active"),
    /** Lifecycle, clocks and channels. */
    revision: integer("revision").notNull().default(1),
    /** Moves once for each committed changeset. */
    worldRevision: integer("world_revision").notNull().default(0),
    internet: text("internet", { enum: INTERNET }).notNull().default("unstated"),
    /** Simulation clock: the fictional time at `simAnchor`, and how fast it runs from there. */
    simTime: integer("sim_time").notNull(),
    simAnchor: integer("sim_anchor").notNull(),
    simRate: real("sim_rate").notNull().default(1),
    simRunning: integer("sim_running", { mode: "boolean" }).notNull().default(false),
    /** Whether resuming a suspended crisis starts the clock again. */
    simResume: integer("sim_resume", { mode: "boolean" }).notNull().default(false),
    /** The scenario exactly as activated. Fixed by trigger. */
    initialSnapshot: text("initial_snapshot").notNull(),
    snapshotHash: text("snapshot_hash").notNull(),
    activatedBy: integer("activated_by").notNull().references(() => ebUser.id),
    activatedAt: integer("activated_at").notNull(),
    concludedAt: integer("concluded_at"),
  },
  (t) => [uniqueIndex("crisis_one_live").on(t.mode).where(sql`mode = 'live' and status <> 'concluded'`)],
);

const instanceId = () => integer("instance_id").notNull().references(() => crisisInstance.id);

export const crisisChannel = sqliteTable(
  "crisis_channel",
  {
    instanceId: instanceId(),
    channel: text("channel", { enum: CHANNELS }).notNull(),
    open: integer("open", { mode: "boolean" }).notNull().default(false),
    deadline: integer("deadline"),
    /** Time left on a deadline frozen by suspension. */
    remaining: integer("remaining"),
  },
  (t) => [primaryKey({ columns: [t.instanceId, t.channel] })],
);

/** The authoritative fictional world, as it is now. Changed only by committing a changeset. */
export const crisisEntity = sqliteTable(
  "crisis_entity",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    kind: text("kind", { enum: KINDS }).notNull(),
    delegationId: integer("delegation_id").references(() => delegation.id),
    data: text("data").notNull(),
    disclosure: text("disclosure").notNull().default("[]"),
    revision: integer("revision").notNull(),
    retiredAt: integer("retired_at"),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    index("crisis_entity_kind").on(t.instanceId, t.kind),
    uniqueIndex("crisis_one_profile").on(t.instanceId, t.delegationId).where(sql`kind = 'national_profile' and retired_at is null`),
    uniqueIndex("crisis_one_nation_record").on(t.instanceId, t.delegationId, t.kind).where(sql`kind in ('economy', 'domestic') and retired_at is null`),
  ],
);

/** References between live objects, kept so the database can refuse dangling ones. */
export const crisisLink = sqliteTable(
  "crisis_link",
  {
    instanceId: instanceId(),
    fromId: text("from_id").notNull(),
    toId: text("to_id").notNull(),
    relation: text("relation").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.fromId, t.toId, t.relation] }),
    foreignKey({ columns: [t.instanceId, t.fromId], foreignColumns: [crisisEntity.instanceId, crisisEntity.id] }),
    foreignKey({ columns: [t.instanceId, t.toId], foreignColumns: [crisisEntity.instanceId, crisisEntity.id] }),
    index("crisis_link_to").on(t.instanceId, t.toId),
  ],
);

/** Proposed changes. Nothing here affects the world until committed. */
export const crisisChangeset = sqliteTable(
  "crisis_changeset",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    title: text("title").notNull(),
    basis: text("basis", { enum: ["activation", "preparation", "event", "adjudication", "correction"] }).notNull(),
    basisEntityId: text("basis_entity_id"),
    reason: text("reason").notNull().default(""),
    status: text("status", { enum: ["draft", "committed", "discarded"] }).notNull().default("draft"),
    revision: integer("revision").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at").notNull(),
    committedBy: text("committed_by"),
    committedAt: integer("committed_at"),
    worldRevision: integer("world_revision"),
  },
  (t) => [primaryKey({ columns: [t.instanceId, t.id] })],
);

export const crisisChange = sqliteTable(
  "crisis_change",
  {
    instanceId: instanceId(),
    changesetId: text("changeset_id").notNull(),
    entityId: text("entity_id").notNull(),
    position: integer("position").notNull(),
    op: text("op", { enum: CHANGE_OPS }).notNull(),
    kind: text("kind", { enum: KINDS }).notNull(),
    delegationId: integer("delegation_id").references(() => delegation.id),
    /** The object's revision when the change was drafted. Null for a new object. */
    baseRevision: integer("base_revision"),
    data: text("data").notNull(),
    disclosure: text("disclosure").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.changesetId, t.entityId] }),
    foreignKey({ columns: [t.instanceId, t.changesetId], foreignColumns: [crisisChangeset.instanceId, crisisChangeset.id] }),
  ],
);

/** One edit to a draft, kept so that it can be undone. Means nothing once the draft is settled. */
export const crisisDraftStep = sqliteTable(
  "crisis_draft_step",
  {
    instanceId: instanceId(),
    changesetId: text("changeset_id").notNull(),
    seq: integer("seq").notNull(),
    entityId: text("entity_id").notNull(),
    /** The change the draft held for the object before, as JSON. Null if it held none. */
    before: text("before"),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.changesetId, t.seq] }),
    foreignKey({ columns: [t.instanceId, t.changesetId], foreignColumns: [crisisChangeset.instanceId, crisisChangeset.id] }),
  ],
);

/** Each committed state of each object. Never altered or deleted (triggers). */
export const crisisRevision = sqliteTable(
  "crisis_revision",
  {
    instanceId: instanceId(),
    entityId: text("entity_id").notNull(),
    revision: integer("revision").notNull(),
    changesetId: text("changeset_id").notNull(),
    worldRevision: integer("world_revision").notNull(),
    kind: text("kind", { enum: KINDS }).notNull(),
    delegationId: integer("delegation_id").references(() => delegation.id),
    data: text("data").notNull(),
    disclosure: text("disclosure").notNull(),
    retired: integer("retired", { mode: "boolean" }).notNull(),
    at: integer("at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.entityId, t.revision] }),
    foreignKey({ columns: [t.instanceId, t.entityId], foreignColumns: [crisisEntity.instanceId, crisisEntity.id] }),
    foreignKey({ columns: [t.instanceId, t.changesetId], foreignColumns: [crisisChangeset.instanceId, crisisChangeset.id] }),
  ],
);

/** A delegation's directive, communiqué or press release. The author is always kept, whatever is shown. */
export const crisisDocument = sqliteTable(
  "crisis_document",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    type: text("type", { enum: DOCUMENT_TYPES }).notNull(),
    delegationId: integer("delegation_id").notNull().references(() => delegation.id),
    attribution: text("attribution", { enum: ["attributed", "anonymous", "pseudonymous"] }).notNull().default("attributed"),
    pseudonym: text("pseudonym"),
    status: text("status", { enum: ["draft", "submitted", "withdrawn"] }).notNull().default("draft"),
    revision: integer("revision").notNull().default(1),
    createdAt: integer("created_at").notNull(),
    submittedAt: integer("submitted_at"),
    /** The sealed version that was last submitted, or opened for signature. */
    submittedVersion: integer("submitted_version"),
  },
  (t) => [primaryKey({ columns: [t.instanceId, t.id] }), index("crisis_document_author").on(t.instanceId, t.delegationId)],
);

export const crisisDocumentVersion = sqliteTable(
  "crisis_document_version",
  {
    instanceId: instanceId(),
    documentId: text("document_id").notNull(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    savedAt: integer("saved_at").notNull(),
    /** JSON: attribution, parties, addressees, places and files. Fixed with the text once sealed. */
    meta: text("meta").notNull().default("{}"),
    /** A submitted or signed version. Fixed by trigger. */
    sealed: integer("sealed", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.documentId, t.number] }),
    foreignKey({ columns: [t.instanceId, t.documentId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/** A delegation's own consent to one sealed version. */
export const crisisSignature = sqliteTable(
  "crisis_signature",
  {
    instanceId: instanceId(),
    documentId: text("document_id").notNull(),
    version: integer("version").notNull(),
    delegationId: integer("delegation_id").notNull().references(() => delegation.id),
    consentedAt: integer("consented_at").notNull(),
    /** SHA-256 of the version as it was when consent was given. */
    contentHash: text("content_hash").notNull().default(""),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.documentId, t.version, t.delegationId] }),
    foreignKey({
      columns: [t.instanceId, t.documentId, t.version],
      foreignColumns: [crisisDocumentVersion.instanceId, crisisDocumentVersion.documentId, crisisDocumentVersion.number],
    }),
  ],
);

/** The submissions an adjudication answers. */
export const crisisAdjudicationDocument = sqliteTable(
  "crisis_adjudication_document",
  {
    instanceId: instanceId(),
    adjudicationId: text("adjudication_id").notNull(),
    documentId: text("document_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.adjudicationId, t.documentId] }),
    foreignKey({ columns: [t.instanceId, t.adjudicationId], foreignColumns: [crisisEntity.instanceId, crisisEntity.id] }),
    foreignKey({ columns: [t.instanceId, t.documentId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/** A file attached to reports. The bytes are on disk, written once and checked on every read. */
export const crisisAttachment = sqliteTable(
  "crisis_attachment",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    name: text("name").notNull(),
    mime: text("mime", { enum: ["application/pdf", "image/png", "image/jpeg"] }).notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    uploadedBy: text("uploaded_by").notNull(),
    uploadedAt: integer("uploaded_at").notNull(),
    /** Set for a delegation's own upload. Null for the Board's files. */
    delegationId: integer("delegation_id").references(() => delegation.id),
  },
  (t) => [primaryKey({ columns: [t.instanceId, t.id] })],
);

/** What happened to a document after it was written. Appended to, never changed (triggers). */
export const crisisDocumentEvent = sqliteTable(
  "crisis_document_event",
  {
    instanceId: instanceId(),
    documentId: text("document_id").notNull(),
    seq: integer("seq").notNull(),
    type: text("type", { enum: ["opened", "submitted", "declined", "consent_withdrawn", "withdrawn", "terminated"] }).notNull(),
    version: integer("version").notNull(),
    /** Null for the Board. */
    delegationId: integer("delegation_id").references(() => delegation.id),
    reason: text("reason").notNull().default(""),
    at: integer("at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.documentId, t.seq] }),
    foreignKey({ columns: [t.instanceId, t.documentId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/** The Board's reply on behalf of a simulated external entity. Nothing leaves the application. */
export const crisisResponse = sqliteTable(
  "crisis_response",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    documentId: text("document_id").notNull(),
    fromName: text("from_name").notNull(),
    body: text("body").notNull(),
    respondedBy: text("responded_by").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.documentId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/** Which publication came from which press release. Board only: the publication itself does not say. */
export const crisisRelease = sqliteTable(
  "crisis_release",
  {
    instanceId: instanceId(),
    documentId: text("document_id").notNull(),
    version: integer("version").notNull(),
    entityId: text("entity_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.entityId] }),
    foreignKey({ columns: [t.instanceId, t.documentId, t.version], foreignColumns: [crisisDocumentVersion.instanceId, crisisDocumentVersion.documentId, crisisDocumentVersion.number] }),
    foreignKey({ columns: [t.instanceId, t.entityId], foreignColumns: [crisisEntity.instanceId, crisisEntity.id] }),
  ],
);

/** A copy of a report as the sharing delegation held it at that moment. */
export const crisisIntelShare = sqliteTable(
  "crisis_intel_share",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    entityId: text("entity_id").notNull(),
    fromDelegationId: integer("from_delegation_id").notNull().references(() => delegation.id),
    toDelegationId: integer("to_delegation_id").notNull().references(() => delegation.id),
    snapshot: text("snapshot").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.entityId], foreignColumns: [crisisEntity.instanceId, crisisEntity.id] }),
    uniqueIndex("crisis_share_once").on(t.instanceId, t.entityId, t.fromDelegationId, t.toDelegationId, t.snapshot),
  ],
);

/**
 * The Board's working file on one or more related submissions. Confidential.
 * The decision itself is an `adjudication` object in the world, with its history.
 */
export const crisisCase = sqliteTable(
  "crisis_case",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    title: text("title").notNull(),
    /** Which chair is reading it. Either may still act on it. */
    assigneeId: integer("assignee_id").references(() => ebUser.id),
    revision: integer("revision").notNull().default(1),
    /** Set once an outcome has been recorded. */
    adjudicationId: text("adjudication_id"),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.adjudicationId], foreignColumns: [crisisEntity.instanceId, crisisEntity.id] }),
  ],
);

/** A submission belongs to one file at most. */
export const crisisCaseDocument = sqliteTable(
  "crisis_case_document",
  {
    instanceId: instanceId(),
    documentId: text("document_id").notNull(),
    caseId: text("case_id").notNull(),
    /** The submitted version the Board last said it had read. */
    readVersion: integer("read_version").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.documentId] }),
    foreignKey({ columns: [t.instanceId, t.caseId], foreignColumns: [crisisCase.instanceId, crisisCase.id] }),
    foreignKey({ columns: [t.instanceId, t.documentId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/** A conflict, dependency or connection the Board has recorded between two submissions. */
export const crisisDocumentLink = sqliteTable(
  "crisis_document_link",
  {
    instanceId: instanceId(),
    fromId: text("from_id").notNull(),
    toId: text("to_id").notNull(),
    relation: text("relation", { enum: LINK_RELATIONS }).notNull(),
    note: text("note").notNull().default(""),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.fromId, t.toId, t.relation] }),
    foreignKey({ columns: [t.instanceId, t.fromId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
    foreignKey({ columns: [t.instanceId, t.toId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/** Internal to the Board. Added to, never altered (triggers). */
export const crisisCaseNote = sqliteTable(
  "crisis_case_note",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    caseId: text("case_id").notNull(),
    body: text("body").notNull(),
    author: text("author").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.caseId], foreignColumns: [crisisCase.instanceId, crisisCase.id] }),
  ],
);

/** A question from the Board to the author of a submission, and the one reply. */
export const crisisClarification = sqliteTable(
  "crisis_clarification",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    documentId: text("document_id").notNull(),
    version: integer("version").notNull(),
    question: text("question").notNull(),
    askedBy: text("asked_by").notNull(),
    askedAt: integer("asked_at").notNull(),
    answer: text("answer"),
    answeredAt: integer("answered_at"),
    cancelledAt: integer("cancelled_at"),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.documentId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/**
 * A publication package: the Board's own draft change set, other drafts taken
 * into it, and replies to communiqués, published together or not at all.
 */
export const crisisPackage = sqliteTable(
  "crisis_package",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    title: text("title").notNull(),
    /** Holds what was composed here. */
    changesetId: text("changeset_id").notNull(),
    status: text("status", { enum: ["draft", "published", "discarded"] }).notNull().default("draft"),
    revision: integer("revision").notNull().default(1),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at").notNull(),
    publishedBy: text("published_by"),
    publishedAt: integer("published_at"),
    worldRevision: integer("world_revision"),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.changesetId], foreignColumns: [crisisChangeset.instanceId, crisisChangeset.id] }),
    uniqueIndex("crisis_package_draft_own").on(t.instanceId, t.changesetId),
  ],
);

/** A draft made elsewhere (map, registry, adjudication) which this package publishes. */
export const crisisPackageDraft = sqliteTable(
  "crisis_package_draft",
  {
    instanceId: instanceId(),
    packageId: text("package_id").notNull(),
    changesetId: text("changeset_id").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.changesetId] }),
    foreignKey({ columns: [t.instanceId, t.packageId], foreignColumns: [crisisPackage.instanceId, crisisPackage.id] }),
    foreignKey({ columns: [t.instanceId, t.changesetId], foreignColumns: [crisisChangeset.instanceId, crisisChangeset.id] }),
  ],
);

/** A reply to a communiqué, held until its package is published. */
export const crisisPackageResponse = sqliteTable(
  "crisis_package_response",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    packageId: text("package_id").notNull(),
    documentId: text("document_id").notNull(),
    fromName: text("from_name").notNull(),
    body: text("body").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.packageId], foreignColumns: [crisisPackage.instanceId, crisisPackage.id] }),
    foreignKey({ columns: [t.instanceId, t.documentId], foreignColumns: [crisisDocument.instanceId, crisisDocument.id] }),
  ],
);

/**
 * When a package is to be published. This row, not anything held in memory, is
 * what makes a publication happen once: it is settled in the same transaction.
 */
export const crisisSchedule = sqliteTable(
  "crisis_schedule",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    packageId: text("package_id").notNull(),
    title: text("title").notNull(),
    trigger: text("trigger", { enum: TRIGGER_KEYS }).notNull(),
    /** Conference or simulation time, according to the trigger. */
    at: integer("at"),
    condition: text("condition").notNull().default(""),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    status: text("status", { enum: ["scheduled", "review", "published", "cancelled"] }).notNull().default("scheduled"),
    /** Why it is waiting for review, or was cancelled. */
    reason: text("reason").notNull().default(""),
    revision: integer("revision").notNull().default(1),
    /** Set only when a chair has pre-approved automatic publication of exactly this content. */
    approvedHash: text("approved_hash"),
    approvedBy: integer("approved_by").references(() => ebUser.id),
    approvedAt: integer("approved_at"),
    /** The warnings the approving chair accepted, as JSON. */
    acknowledged: text("acknowledged").notNull().default("[]"),
    /** A scenario event this was planned from, if any. */
    eventEntityId: text("event_entity_id"),
    createdBy: text("created_by").notNull(),
    createdAt: integer("created_at").notNull(),
    settledAt: integer("settled_at"),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.packageId], foreignColumns: [crisisPackage.instanceId, crisisPackage.id] }),
    uniqueIndex("crisis_schedule_open").on(t.instanceId, t.packageId).where(sql`status in ('scheduled', 'review')`),
  ],
);

/**
 * What the Board has chosen to tell delegations about a decision. Appended to,
 * never changed (triggers): a later release answers an earlier one. The case
 * account and internal notes are not copied here.
 */
export const crisisOutcomeRelease = sqliteTable(
  "crisis_outcome_release",
  {
    instanceId: instanceId(),
    id: text("id").notNull(),
    documentId: text("document_id").notNull(),
    /** The submitted version that was answered. Its joint signatories are told too. */
    version: integer("version").notNull(),
    outcome: text("outcome", { enum: OUTCOME_KEYS }).notNull(),
    progress: text("progress", { enum: PROGRESS_KEYS }).notNull(),
    message: text("message").notNull().default(""),
    releasedBy: text("released_by").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.instanceId, t.id] }),
    foreignKey({ columns: [t.instanceId, t.documentId, t.version], foreignColumns: [crisisDocumentVersion.instanceId, crisisDocumentVersion.documentId, crisisDocumentVersion.number] }),
    index("crisis_outcome_document").on(t.instanceId, t.documentId),
  ],
);

/** Which notifications a delegation has read. Nothing else depends on it. */
export const crisisNoticeRead = sqliteTable(
  "crisis_notice_read",
  {
    instanceId: instanceId(),
    delegationId: integer("delegation_id").notNull().references(() => delegation.id),
    key: text("key").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.instanceId, t.delegationId, t.key] })],
);

/** A chair's test sign-in as a delegation, into one rehearsal only. Never valid for the live crisis or for committee business. */
export const crisisRehearsalAccess = sqliteTable("crisis_rehearsal_access", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  instanceId: instanceId(),
  delegationId: integer("delegation_id").notNull().references(() => delegation.id),
  issuedBy: integer("issued_by").notNull().references(() => ebUser.id),
  issuedAt: integer("issued_at").notNull(),
  revokedAt: integer("revoked_at"),
});
