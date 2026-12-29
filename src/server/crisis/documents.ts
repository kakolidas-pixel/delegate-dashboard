/**
 * A delegation's documents, signatures and intelligence sharing. The delegation
 * always comes from its session. Every action checks the Board's switches inside
 * the transaction that makes the change.
 */
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { channelOf, Content, type DelegateCommand, type DelegateDesk, type DocumentType, type DocumentView, type Meta, type SharedReport, type VersionView } from "../../lib/crisis/documents";
import { emptyText, plainText, type RichText } from "../../lib/crisis/richtext";
import { CHANNELS, type Channel } from "../../lib/crisis/types";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { crisisAttachment, crisisClarification, crisisDocument, crisisDocumentEvent, crisisDocumentVersion, crisisIntelShare, crisisOutcomeRelease, crisisResponse, crisisSignature } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import { keepFile } from "./attachments";
import type { Reader, Tx } from "./changes";
import { refuse, stale } from "./errors";
import { channelRefusal, channelsOf, instanceFor } from "./instance";
import { worldFor } from "./view";

/** `rehearsal` is set for a chair's test access, and confines every action to that rehearsal. */
export type Author = { id: number; name: string; rehearsal?: number };
/** A generous ceiling on disk use, not a rule of the simulation. */
const MAX_UPLOADS = 200;

type Row = typeof crisisDocument.$inferSelect;
type VersionRow = typeof crisisDocumentVersion.$inferSelect;

/** The crisis this delegation may act in. With a channel, that channel must be open too. */
function gate(db: Reader, who: Author, channel: Channel | null, now: number) {
  const c = instanceFor(db, who.rehearsal);
  if (!c || c.status === "concluded") return refuse("No crisis is running.", 403);
  if (!channelsOf(db, c.id).find((r) => r.channel === "delegate_access")?.open) refuse("The Board has closed delegate access to the crisis.", 403);
  if (channel) {
    const refusal = channelRefusal(db, channel, now, who.rehearsal);
    if (refusal) refuse(refusal, 403);
  }
  return c;
}

const log = (tx: Tx, who: Author, instanceId: number, action: string, subject: string, detail?: object) =>
  recordAudit(tx, { actorKind: "delegate", actorId: who.id, actorLabel: who.rehearsal === undefined ? who.name : `${who.name} (test access)`, action: `crisis.${action}`, subject, detail: { instanceId, ...detail } });

export const metaOf = (v: VersionRow) => JSON.parse(v.meta) as Meta;

export const roster = (db: Reader) => db.select({ id: delegation.id, name: delegation.name, code: delegation.code }).from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.name)).all();

export const versionsOf = (db: Reader, instanceId: number, documentId: string) =>
  db.select().from(crisisDocumentVersion).where(and(eq(crisisDocumentVersion.instanceId, instanceId), eq(crisisDocumentVersion.documentId, documentId))).orderBy(asc(crisisDocumentVersion.number)).all();

export const eventsOf = (db: Reader, instanceId: number, documentId: string) =>
  db.select().from(crisisDocumentEvent).where(and(eq(crisisDocumentEvent.instanceId, instanceId), eq(crisisDocumentEvent.documentId, documentId))).orderBy(asc(crisisDocumentEvent.seq)).all();

export function addEvent(tx: Tx, instanceId: number, documentId: string, event: Pick<typeof crisisDocumentEvent.$inferInsert, "type" | "version" | "delegationId" | "reason">, now: number) {
  const seq = (eventsOf(tx, instanceId, documentId).at(-1)?.seq ?? 0) + 1;
  tx.insert(crisisDocumentEvent).values({ instanceId, documentId, seq, at: now, ...event }).run();
}

export const documentRow = (db: Reader, instanceId: number, documentId: string) =>
  db.select().from(crisisDocument).where(and(eq(crisisDocument.instanceId, instanceId), eq(crisisDocument.id, documentId))).get();

const where = (row: Row) => and(eq(crisisDocument.instanceId, row.instanceId), eq(crisisDocument.id, row.id));

/** Another delegation's document is answered exactly as one that does not exist. */
const missing = () => refuse("That document does not exist.", 404);

/** With `revision` null the caller checks staleness itself. */
function ownDocument(tx: Tx, instanceId: number, documentId: string, who: Author, revision: number | null) {
  const row = documentRow(tx, instanceId, documentId);
  if (!row || row.delegationId !== who.id) return missing();
  if (row.status === "withdrawn") refuse("That document has been withdrawn.");
  if (eventsOf(tx, instanceId, documentId).some((e) => e.type === "terminated")) refuse("That agreement has been terminated.");
  if (revision !== null && row.revision !== revision) throw stale();
  return row;
}

/** The fingerprint a signature is bound to: the type, text, everything fixed with it, and the files' own checksums. */
export function hashOf(db: Reader, type: DocumentType, v: Pick<VersionRow, "instanceId" | "title" | "body" | "meta">) {
  const ids = (JSON.parse(v.meta) as Meta).attachmentIds;
  const files = ids.length
    ? db.select({ id: crisisAttachment.id, sha256: crisisAttachment.sha256 }).from(crisisAttachment).where(and(eq(crisisAttachment.instanceId, v.instanceId), inArray(crisisAttachment.id, ids))).orderBy(asc(crisisAttachment.id)).all()
    : [];
  return createHash("sha256").update(JSON.stringify([type, v.title, v.body, v.meta, files])).digest("hex");
}

const signaturesOf = (db: Reader, instanceId: number, documentId: string) =>
  db.select().from(crisisSignature).where(and(eq(crisisSignature.instanceId, instanceId), eq(crisisSignature.documentId, documentId))).orderBy(asc(crisisSignature.consentedAt), asc(crisisSignature.delegationId)).all();

export function versionView(db: Reader, row: Row, v: VersionRow): VersionView {
  const meta = metaOf(v);
  const names = new Map(db.select({ id: delegation.id, name: delegation.name }).from(delegation).all().map((d) => [d.id, d.name]));
  const events = eventsOf(db, row.instanceId, row.id).filter((e) => e.version === v.number);
  const withdrawn = new Set(events.filter((e) => e.type === "consent_withdrawn").map((e) => e.delegationId));
  const hash = hashOf(db, row.type, v);
  const signed = signaturesOf(db, row.instanceId, row.id).filter((s) => s.version === v.number);
  const standing = new Set(signed.filter((s) => !withdrawn.has(s.delegationId)).map((s) => s.delegationId));
  const files = meta.attachmentIds.length
    ? db.select({ id: crisisAttachment.id, name: crisisAttachment.name }).from(crisisAttachment).where(and(eq(crisisAttachment.instanceId, row.instanceId), inArray(crisisAttachment.id, meta.attachmentIds))).all()
    : [];
  return {
    ...meta,
    number: v.number,
    title: v.title,
    body: JSON.parse(v.body) as RichText,
    savedAt: v.savedAt,
    sealed: v.sealed,
    hash,
    intact: signed.every((s) => s.contentHash === hash),
    files,
    parties: meta.partyIds.map((p) => names.get(p) ?? "Removed delegation"),
    signatures: signed.map((s) => ({ delegationId: s.delegationId, name: names.get(s.delegationId) ?? "Removed delegation", at: s.consentedAt, hash: s.contentHash, withdrawn: withdrawn.has(s.delegationId) })),
    // A later signature answers an earlier refusal.
    declined: [...new Set(events.filter((e) => e.type === "declined" && !standing.has(e.delegationId!)).map((e) => names.get(e.delegationId!) ?? ""))],
    complete: v.sealed && [row.delegationId, ...meta.partyIds].every((p) => standing.has(p)),
  };
}

/** One document as one delegation may see it, or null. `viewer` null is the Board, which sees what was sent to it. */
export function documentView(db: Reader, row: Row, viewer: number | null): DocumentView | null {
  const mine = viewer === row.delegationId;
  const all = versionsOf(db, row.instanceId, row.id);
  const named = (v: VersionRow) => v.sealed && metaOf(v).partyIds.includes(viewer!);
  // Drafts are the author's alone. The Board sees fixed versions of what was submitted or opened.
  const shown = mine ? all : viewer === null ? (row.submittedVersion ? all.filter((v) => v.sealed && v.number <= row.submittedVersion!) : []) : all.filter(named);
  if (!shown.length) return null;
  const events = eventsOf(db, row.instanceId, row.id);
  const numbers = new Set(shown.map((v) => v.number));
  const names = new Map(db.select({ id: delegation.id, name: delegation.name }).from(delegation).all().map((d) => [d.id, d.name]));
  const terminated = events.some((e) => e.type === "terminated");
  const latest = all.at(-1)!;
  const offered = latest.sealed && row.submittedVersion !== latest.number;
  const views = shown.map((v) => versionView(db, row, v));
  const last = views.at(-1)!;
  const current = viewer !== null && latest.number === last.number && latest.sealed && row.status !== "withdrawn" && !terminated;
  const mySignature = last.signatures.find((s) => s.delegationId === viewer);
  const submittedNames = row.submittedVersion ? metaOf(all.find((v) => v.number === row.submittedVersion)!).partyIds : [];
  const answered = viewer === null || mine || submittedNames.includes(viewer);
  // A delegation left out of the version that was sent is told nothing of the sending.
  const fixed = views.filter((v) => v.sealed).at(-1);
  const revocable = fixed?.signatures.find((s) => s.delegationId === viewer);
  return {
    id: row.id,
    type: row.type,
    authorId: row.delegationId,
    author: names.get(row.delegationId) ?? "Removed delegation",
    mine,
    status: terminated ? "terminated" : row.status === "withdrawn" ? "withdrawn" : !answered ? "draft" : row.status === "draft" && offered ? "open" : row.status,
    revision: mine ? row.revision : 0,
    submittedVersion: answered ? row.submittedVersion : null,
    createdAt: row.createdAt,
    submittedAt: answered ? row.submittedAt : null,
    versions: views,
    events: events.filter((e) => numbers.has(e.version)).map((e) => ({ type: e.type, version: e.version, by: e.delegationId === null ? "Executive Board" : (names.get(e.delegationId) ?? ""), reason: e.reason, at: e.at })),
    responses: answered
      ? db.select().from(crisisResponse).where(and(eq(crisisResponse.instanceId, row.instanceId), eq(crisisResponse.documentId, row.id))).orderBy(asc(crisisResponse.at)).all().map((r) => ({ id: r.id, fromName: r.fromName, body: r.body, at: r.at }))
      : [],
    may: {
      sign: current && !mine && !mySignature,
      decline: current && !mine && !mySignature && !last.declined.includes(names.get(viewer!) ?? ""),
      // Applies to the last fixed version, which an author may already be redrafting.
      revoke: viewer !== null && row.status !== "withdrawn" && !terminated && !!revocable && !revocable.withdrawn && (row.type === "agreement" || !mine),
    },
  };
}

export const documentsOf = (db: Reader, instanceId: number) =>
  db.select().from(crisisDocument).where(eq(crisisDocument.instanceId, instanceId)).orderBy(desc(crisisDocument.createdAt), asc(crisisDocument.id)).all();

export const shareView = (db: Reader, row: typeof crisisIntelShare.$inferSelect): SharedReport => {
  const names = new Map(db.select({ id: delegation.id, name: delegation.name }).from(delegation).all().map((d) => [d.id, d.name]));
  const { title, data } = JSON.parse(row.snapshot) as { title: string; data: Record<string, unknown> };
  return { id: row.id, from: names.get(row.fromDelegationId) ?? "", to: names.get(row.toDelegationId) ?? "", title, data, at: row.at };
};

const reportsOf = (db: Reader, instanceId: number, delegationId: number, now: number) =>
  worldFor(db, instanceId, { kind: "delegation", id: delegationId }, now).filter((i) => i.kind === "intelligence" && i.level === "full");

export function delegateDesk(db: Db, who: Author, now = Date.now()): DelegateDesk {
  return db.transaction((tx) => {
    const empty = { available: false, me: who.id, open: {}, documents: [], delegations: [], actors: [], places: [], reports: [], shared: [], received: [], clarifications: [], outcomes: [] };
    const c = instanceFor(tx, who.rehearsal);
    if (!c || c.status === "concluded" || !channelsOf(tx, c.id).find((r) => r.channel === "delegate_access")?.open) return empty;
    const items = worldFor(tx, c.id, { kind: "delegation", id: who.id }, now);
    const named = (kind: string) => items.filter((i) => i.kind === kind).map((i) => ({ id: i.id, name: i.title }));
    const shares = tx.select().from(crisisIntelShare).where(eq(crisisIntelShare.instanceId, c.id)).orderBy(desc(crisisIntelShare.at)).all();
    return {
      available: true,
      me: who.id,
      open: Object.fromEntries(CHANNELS.filter((x) => x !== "delegate_access").map((x) => [x === "signature" ? "agreement" : x, !channelRefusal(tx, x, now, who.rehearsal)])),
      documents: documentsOf(tx, c.id).flatMap((row) => documentView(tx, row, who.id) ?? []),
      delegations: roster(tx).filter((d) => d.id !== who.id).map(({ id, name }) => ({ id, name })),
      actors: named("external_actor"),
      places: named("geo_feature"),
      reports: reportsOf(tx, c.id, who.id, now).map((i) => ({ id: i.id, name: i.title })),
      shared: shares.filter((s) => s.fromDelegationId === who.id).map((s) => shareView(tx, s)),
      received: shares.filter((s) => s.toDelegationId === who.id).map((s) => shareView(tx, s)),
      clarifications: tx
        .select({ q: crisisClarification, title: crisisDocumentVersion.title })
        .from(crisisClarification)
        .innerJoin(crisisDocument, and(eq(crisisDocument.instanceId, crisisClarification.instanceId), eq(crisisDocument.id, crisisClarification.documentId)))
        .innerJoin(
          crisisDocumentVersion,
          and(eq(crisisDocumentVersion.instanceId, crisisClarification.instanceId), eq(crisisDocumentVersion.documentId, crisisClarification.documentId), eq(crisisDocumentVersion.number, crisisClarification.version)),
        )
        .where(and(eq(crisisClarification.instanceId, c.id), eq(crisisDocument.delegationId, who.id), isNull(crisisClarification.cancelledAt)))
        .orderBy(asc(crisisClarification.askedAt))
        .all()
        // Who on the Board asked is not the delegation's business.
        .map(({ q, title }) => ({ id: q.id, documentId: q.documentId, version: q.version, question: q.question, askedAt: q.askedAt, answer: q.answer, answeredAt: q.answeredAt, cancelled: false, title })),
      outcomes: outcomesFor(tx, c.id, who.id),
    };
  });
}

/** Released outcomes on documents this delegation wrote, or joined in the version answered. */
function outcomesFor(db: Reader, instanceId: number, delegationId: number) {
  return db
    .select()
    .from(crisisOutcomeRelease)
    .where(eq(crisisOutcomeRelease.instanceId, instanceId))
    .orderBy(asc(sql`rowid`))
    .all()
    .filter((r) => {
      if (documentRow(db, instanceId, r.documentId)?.delegationId === delegationId) return true;
      const version = versionsOf(db, instanceId, r.documentId).find((v) => v.number === r.version);
      return !!version && metaOf(version).partyIds.includes(delegationId);
    })
    .map((r) => ({ id: r.id, documentId: r.documentId, version: r.version, outcome: r.outcome, progress: r.progress, message: r.message, at: r.at }));
}

/** Checks that everything a draft points at is something this delegation may point at. */
function checkContent(tx: Tx, instanceId: number, who: Author, type: DocumentType, content: Content, before: Meta, now: number): Meta {
  const { attribution, pseudonym, partyIds, actorIds, addressee, locationIds, customPoints = [], attachmentIds } = content;
  // Keys in one order: the stored text of this is compared and hashed.
  const meta: Meta = { attribution, pseudonym, partyIds, actorIds, addressee, locationIds, customPoints, attachmentIds };
  const active = new Set(roster(tx).map((d) => d.id));
  meta.partyIds = [...new Set(meta.partyIds)];
  if (meta.partyIds.some((p) => p === who.id || !active.has(p))) refuse("Ask other delegations on the roster to sign.");
  if (type !== "press_release") {
    meta.attribution = "attributed";
    meta.pseudonym = "";
  }
  if (type !== "communique") {
    meta.actorIds = [];
    meta.addressee = "";
  }
  const visible = new Map(worldFor(tx, instanceId, { kind: "delegation", id: who.id }, now).map((i) => [i.id, i.kind]));
  // What was already named stays nameable if the Board has since withdrawn it.
  if (meta.locationIds.some((x) => visible.get(x) !== "geo_feature" && !before.locationIds.includes(x))) refuse("That place is not one you have been shown.");
  if (meta.actorIds.some((x) => visible.get(x) !== "external_actor" && !before.actorIds.includes(x))) refuse("That addressee is not in your directory.");
  if (meta.attachmentIds.length) {
    const own = tx
      .select({ id: crisisAttachment.id })
      .from(crisisAttachment)
      .where(and(eq(crisisAttachment.instanceId, instanceId), eq(crisisAttachment.delegationId, who.id), inArray(crisisAttachment.id, meta.attachmentIds)))
      .all();
    if (own.length !== new Set(meta.attachmentIds).size) refuse("Attach files your delegation uploaded.");
  }
  return meta;
}

const noMeta = (): Meta => ({ attribution: "attributed", pseudonym: "", partyIds: [], actorIds: [], addressee: "", locationIds: [], customPoints: [], attachmentIds: [] });

/** What must be there before a text is fixed. A draft may be saved without it. */
function checkReady(db: Reader, who: Author, type: DocumentType, v: VersionRow) {
  const meta = metaOf(v);
  if (!v.title.trim()) refuse("Give the document a title.");
  if (!plainText(JSON.parse(v.body) as RichText)) refuse("The document has no text.");
  if (type === "communique" && !meta.actorIds.length && !meta.addressee) refuse("Say who the communiqué is addressed to.");
  if (type === "agreement" && !meta.partyIds.length) refuse("Name the other delegations to the agreement.");
  const active = new Set(roster(db).map((d) => d.id));
  if (meta.partyIds.some((p) => !active.has(p))) refuse("A named delegation is no longer on the roster.");
  if (meta.attribution === "pseudonymous") {
    if (!meta.pseudonym) refuse("Choose the pseudonym.");
    const plain = (s: string) => s.toLocaleLowerCase("en").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const chosen = ` ${plain(meta.pseudonym)} `;
    // A pseudonym that names a delegation would either unmask the author or impersonate another.
    if (roster(db).some((d) => chosen.includes(` ${plain(d.name)} `) || chosen.trim() === plain(d.code))) refuse("A pseudonym may not name a delegation.");
  }
}

function seal(tx: Tx, row: Row, v: VersionRow) {
  if (!v.sealed)
    tx.update(crisisDocumentVersion)
      .set({ sealed: true })
      .where(and(eq(crisisDocumentVersion.instanceId, row.instanceId), eq(crisisDocumentVersion.documentId, row.id), eq(crisisDocumentVersion.number, v.number)))
      .run();
}

function consent(tx: Tx, row: Row, v: VersionRow, delegationId: number, now: number) {
  tx.insert(crisisSignature)
    .values({ instanceId: row.instanceId, documentId: row.id, version: v.number, delegationId, consentedAt: now, contentHash: hashOf(tx, row.type, v) })
    .onConflictDoNothing()
    .run();
}

const consentWithdrawn = (db: Reader, row: Row, version: number, delegationId: number) =>
  eventsOf(db, row.instanceId, row.id).some((e) => e.type === "consent_withdrawn" && e.version === version && e.delegationId === delegationId);

/** A version this delegation is named in, or a refusal that says nothing of whether it exists. */
function invited(tx: Tx, instanceId: number, documentId: string, number: number, who: Author) {
  const row = documentRow(tx, instanceId, documentId);
  const all = row ? versionsOf(tx, instanceId, documentId) : [];
  const v = all.find((x) => x.number === number);
  if (!row || !v?.sealed || (row.delegationId !== who.id && !metaOf(v).partyIds.includes(who.id))) return missing();
  return { row, v, latest: all.at(-1)! };
}

/** Returns the document concerned, where there is one. */
export function delegateCommand(db: Db, who: Author, command: DelegateCommand, now = Date.now()): { documentId?: string } {
  return db.transaction(
    (tx) => {
      switch (command.type) {
        case "create": {
          const c = gate(tx, who, null, now);
          const documentId = randomUUID();
          tx.insert(crisisDocument).values({ instanceId: c.id, id: documentId, type: command.documentType, delegationId: who.id, createdAt: now }).run();
          tx.insert(crisisDocumentVersion).values({ instanceId: c.id, documentId, number: 1, title: "", body: JSON.stringify(emptyText()), meta: JSON.stringify(noMeta()), savedAt: now }).run();
          return { documentId };
        }
        case "save": {
          const c = gate(tx, who, null, now);
          const row = ownDocument(tx, c.id, command.documentId, who, null);
          const latest = versionsOf(tx, c.id, row.id).at(-1)!;
          const content = Content.parse(command.content);
          const meta = checkContent(tx, c.id, who, row.type, content, metaOf(latest), now);
          const values = { title: content.title, body: JSON.stringify(content.body), meta: JSON.stringify(meta), savedAt: now };
          // An unchanged save must not start a new version, which would lapse signatures.
          // Checked before staleness, so that a save repeated after a lost reply is not a conflict.
          if (values.title === latest.title && values.body === latest.body && values.meta === latest.meta) return { documentId: row.id };
          if (row.revision !== command.revision) throw stale();
          if (latest.sealed) tx.insert(crisisDocumentVersion).values({ instanceId: c.id, documentId: row.id, number: latest.number + 1, ...values }).run();
          else
            tx.update(crisisDocumentVersion)
              .set(values)
              .where(and(eq(crisisDocumentVersion.instanceId, c.id), eq(crisisDocumentVersion.documentId, row.id), eq(crisisDocumentVersion.number, latest.number)))
              .run();
          tx.update(crisisDocument).set({ attribution: meta.attribution, pseudonym: meta.pseudonym || null, revision: row.revision + 1 }).where(where(row)).run();
          return { documentId: row.id };
        }
        case "open":
        case "submit": {
          const found = documentRow(tx, gate(tx, who, null, now).id, command.documentId);
          if (!found || found.delegationId !== who.id) return missing();
          const c = gate(tx, who, channelOf(found.type), now);
          const row = ownDocument(tx, c.id, command.documentId, who, command.revision);
          const v = versionsOf(tx, c.id, row.id).at(-1)!;
          checkReady(tx, who, row.type, v);
          const parties = metaOf(v).partyIds;
          if (row.submittedVersion === v.number) refuse(row.type === "agreement" ? "That version is already open for signature." : "That version has already been submitted.");
          if (command.type === "open") {
            if (!parties.length) refuse("Name the delegations to sign first.");
            if (v.sealed && row.type !== "agreement") refuse("It is already awaiting their confirmation.");
          } else {
            if (row.type === "agreement") refuse("An agreement is opened for signature, not submitted.");
            if (parties.length) {
              if (!v.sealed) refuse("Ask the joint signatories to confirm this text first.");
              const view = versionView(tx, row, v);
              if (!view.complete) refuse("Every joint signatory must confirm before this can be submitted.");
              if (!view.intact) refuse("This version does not match what was confirmed. Speak to the Board.");
            }
          }
          if (consentWithdrawn(tx, row, v.number, who.id)) refuse("You withdrew your consent to this version. Change the text to make a new one.");
          seal(tx, row, v);
          consent(tx, row, v, who.id, now);
          // An agreement is before the Board from the moment it is offered; other drafts only once submitted.
          const sent = command.type === "submit" || row.type === "agreement";
          tx.update(crisisDocument)
            .set({ revision: row.revision + 1, ...(sent && { status: "submitted" as const, submittedAt: now, submittedVersion: v.number }) })
            .where(where(row))
            .run();
          addEvent(tx, c.id, row.id, { type: sent && row.type !== "agreement" ? "submitted" : "opened", version: v.number, delegationId: who.id }, now);
          log(tx, who, c.id, sent ? "document_submitted" : "document_opened", `crisis_document:${row.id}`, { version: v.number, type: row.type });
          return { documentId: row.id };
        }
        case "sign":
        case "decline": {
          const c = gate(tx, who, null, now);
          const { row, v, latest } = invited(tx, c.id, command.documentId, command.version, who);
          if (row.delegationId === who.id) refuse("Your consent was given when you sent it.");
          gate(tx, who, command.type === "sign" ? channelOf(row.type) : null, now);
          if (c.status === "suspended") refuse("The crisis is suspended.", 403);
          if (row.status === "withdrawn") refuse("That document has been withdrawn.");
          if (eventsOf(tx, c.id, row.id).some((e) => e.type === "terminated")) refuse("That agreement has been terminated.");
          if (latest.number !== v.number) refuse("The text has changed since. Wait to be asked to sign the new version.", 409);
          if (signaturesOf(tx, c.id, row.id).some((s) => s.version === v.number && s.delegationId === who.id))
            refuse(consentWithdrawn(tx, row, v.number, who.id) ? "You withdrew your consent to this version. It needs a new version." : "You have already signed this version.");
          if (command.type === "sign") {
            if (command.hash !== hashOf(tx, row.type, v)) refuse("What you were shown is not what is on record. Reload before signing.", 409);
            consent(tx, row, v, who.id, now);
          } else addEvent(tx, c.id, row.id, { type: "declined", version: v.number, delegationId: who.id }, now);
          log(tx, who, c.id, command.type === "sign" ? "document_signed" : "document_declined", `crisis_document:${row.id}`, { version: v.number });
          return { documentId: row.id };
        }
        case "revoke": {
          const c = gate(tx, who, null, now);
          if (c.status === "suspended") refuse("The crisis is suspended.", 403);
          const { row, v } = invited(tx, c.id, command.documentId, command.version, who);
          if (row.delegationId === who.id && row.type !== "agreement") refuse("Withdraw the document instead.");
          const signed = signaturesOf(tx, c.id, row.id).some((s) => s.version === v.number && s.delegationId === who.id);
          if (!signed || consentWithdrawn(tx, row, v.number, who.id)) refuse("You have no signature on that version to withdraw.");
          addEvent(tx, c.id, row.id, { type: "consent_withdrawn", version: v.number, delegationId: who.id }, now);
          log(tx, who, c.id, "signature_withdrawn", `crisis_document:${row.id}`, { version: v.number });
          return { documentId: row.id };
        }
        case "withdraw": {
          const c = gate(tx, who, null, now);
          if (c.status === "suspended") refuse("The crisis is suspended.", 403);
          const row = ownDocument(tx, c.id, command.documentId, who, command.revision);
          if (row.type === "agreement" && signaturesOf(tx, c.id, row.id).some((s) => s.delegationId !== who.id))
            refuse("Another delegation has signed. You may withdraw your own signature, and the Board records terminations.");
          const v = versionsOf(tx, c.id, row.id).at(-1)!;
          tx.update(crisisDocument).set({ status: "withdrawn", revision: row.revision + 1 }).where(where(row)).run();
          addEvent(tx, c.id, row.id, { type: "withdrawn", version: v.number, delegationId: who.id }, now);
          log(tx, who, c.id, "document_withdrawn", `crisis_document:${row.id}`);
          return { documentId: row.id };
        }
        case "clarify": {
          const c = gate(tx, who, null, now);
          // A closed submission channel does not stop a reply the Board has asked for.
          if (c.status === "suspended") refuse("The crisis is suspended.", 403);
          const question = tx.select().from(crisisClarification).where(and(eq(crisisClarification.instanceId, c.id), eq(crisisClarification.id, command.clarificationId))).get();
          const row = question ? documentRow(tx, c.id, question.documentId) : undefined;
          if (!question || !row || row.delegationId !== who.id) return refuse("That question does not exist.", 404);
          if (question.cancelledAt !== null) refuse("The Board has withdrawn that question.");
          if (question.answeredAt !== null) refuse("That question has already been answered.", 409);
          tx.update(crisisClarification)
            .set({ answer: command.answer, answeredAt: now })
            .where(and(eq(crisisClarification.instanceId, c.id), eq(crisisClarification.id, question.id)))
            .run();
          log(tx, who, c.id, "clarification_answered", `crisis_document:${row.id}`);
          return { documentId: row.id };
        }
        case "share": {
          const c = gate(tx, who, "intelligence_sharing", now);
          const report = reportsOf(tx, c.id, who.id, now).find((i) => i.id === command.reportId) ?? refuse("That report is not one you hold in full.", 404);
          const active = new Set(roster(tx).map((d) => d.id));
          if (command.delegationIds.some((p) => p === who.id || !active.has(p))) refuse("Share with other delegations on the roster.");
          // A copy without pointers to other records or files, which the recipient may not have.
          const data = { ...report.data };
          for (const key of ["locationIds", "aboutIds", "contradictsIds", "supersedesIds"]) delete data[key];
          const snapshot = JSON.stringify({ title: report.title, data });
          for (const to of new Set(command.delegationIds))
            tx.insert(crisisIntelShare).values({ instanceId: c.id, id: randomUUID(), entityId: report.id, fromDelegationId: who.id, toDelegationId: to, snapshot, at: now }).onConflictDoNothing().run();
          log(tx, who, c.id, "intelligence_shared", `crisis_entity:${report.id}`, { to: command.delegationIds });
          return {};
        }
      }
    },
    { behavior: "immediate" },
  );
}

export function uploadDelegateFile(db: Db, who: Author, file: { name: string; data: Uint8Array }, now = Date.now()) {
  const c = gate(db, who, null, now);
  const held = db.select({ id: crisisAttachment.id }).from(crisisAttachment).where(and(eq(crisisAttachment.instanceId, c.id), eq(crisisAttachment.delegationId, who.id))).all().length;
  if (held >= MAX_UPLOADS) refuse("Your delegation has reached the limit on uploaded files. Speak to the Board.");
  return keepFile(db, c.id, file, { delegationId: who.id, label: who.name, audit: (tx, name, attachmentId) => log(tx, who, c.id, "attachment_added", name, { attachmentId }) }, now);
}
