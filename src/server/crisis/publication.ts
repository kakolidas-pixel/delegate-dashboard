/**
 * The Publication Desk. A package is checked and previewed by really applying it
 * inside a transaction that is thrown away, and published by applying the same
 * thing inside one that is kept: everything in it, or nothing.
 */
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { simulationTime } from "../../lib/crisis/clocks";
import { isTimed, type PublicationCommand, type ScheduleStatus, type Trigger } from "../../lib/crisis/publication";
import { isHeld, type Disclosure, type Kind } from "../../lib/crisis/types";
import type { Item } from "../../lib/crisis/views";
import { ruleFor, type Viewer } from "../../lib/crisis/visibility";
import type { Db } from "../db/client";
import {
  crisisChange,
  crisisChangeset,
  crisisEntity,
  crisisInstance,
  crisisPackage,
  crisisPackageDraft,
  crisisPackageResponse,
  crisisResponse,
  crisisRevision,
  crisisSchedule,
} from "../db/crisis-schema";
import type { Actor } from "../proceedings";
import { applyChangeset, audit, createChangeset, packageHolding, putChange, relink, removeChange, theInstance, type Reader, type Tx } from "./changes";
import { documentRow, documentsOf, metaOf, roster, versionsOf } from "./documents";
import { CrisisError, refuse, stale } from "./errors";
import { boardWorld, worldFor } from "./view";

type Package = typeof crisisPackage.$inferSelect;
export type Schedule = typeof crisisSchedule.$inferSelect;
type ChangeRow = typeof crisisChange.$inferSelect;
type Instance = typeof crisisInstance.$inferSelect;

class Rollback extends Error {}
const PREVIEWER: Actor = { id: 0, name: "Preview" };

const openInstance = (db: Reader, instanceId: number) => {
  const c = theInstance(db, instanceId);
  if (c.status === "concluded") refuse("That crisis has concluded. Its record is closed.");
  return c;
};
const packageRow = (db: Reader, instanceId: number, packageId: string) =>
  db.select().from(crisisPackage).where(and(eq(crisisPackage.instanceId, instanceId), eq(crisisPackage.id, packageId))).get() ?? refuse("That package does not exist.", 404);
function openPackage(db: Reader, instanceId: number, packageId: string, expectedRevision?: number) {
  const row = packageRow(db, instanceId, packageId);
  if (row.status !== "draft") refuse(`That package has already been ${row.status}.`, 409);
  if (expectedRevision !== undefined && row.revision !== expectedRevision) throw stale();
  return row;
}
const thisPackage = (p: Package) => and(eq(crisisPackage.instanceId, p.instanceId), eq(crisisPackage.id, p.id));
const touch = (tx: Tx, p: Package, set: Partial<Package> = {}) => tx.update(crisisPackage).set({ ...set, revision: p.revision + 1 }).where(thisPackage(p)).run();

const changesetRow = (db: Reader, instanceId: number, changesetId: string) =>
  db.select().from(crisisChangeset).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.id, changesetId))).get();
const changesOf = (db: Reader, instanceId: number, changesetId: string) =>
  db.select().from(crisisChange).where(and(eq(crisisChange.instanceId, instanceId), eq(crisisChange.changesetId, changesetId))).orderBy(asc(crisisChange.position)).all();
const attachedTo = (db: Reader, p: Package) =>
  db.select().from(crisisPackageDraft).where(and(eq(crisisPackageDraft.instanceId, p.instanceId), eq(crisisPackageDraft.packageId, p.id))).orderBy(asc(crisisPackageDraft.position)).all();
const responsesOf = (db: Reader, p: Package) =>
  db.select().from(crisisPackageResponse).where(and(eq(crisisPackageResponse.instanceId, p.instanceId), eq(crisisPackageResponse.packageId, p.id))).orderBy(asc(crisisPackageResponse.id)).all();

/** What the package holds now: the drafts taken into it first, then its own. */
function contentsOf(db: Reader, p: Package) {
  const sets = [...attachedTo(db, p).map((a) => a.changesetId), p.changesetId].map((changesetId) => ({
    set: changesetRow(db, p.instanceId, changesetId)!,
    changes: changesOf(db, p.instanceId, changesetId),
    own: changesetId === p.changesetId,
  }));
  return { sets, responses: responsesOf(db, p) };
}
type Contents = ReturnType<typeof contentsOf>;

/** An approval or a publication is of exactly this. Any edit to any part changes it. */
function fingerprintOf({ sets, responses }: Contents) {
  const content = [
    sets.map((s) => [s.set.id, s.set.basis, s.set.basisEntityId, s.changes.map((c) => [c.entityId, c.op, c.kind, c.delegationId, c.baseRevision, c.data, c.disclosure])]),
    responses.map((r) => [r.documentId, r.fromName, r.body]),
  ];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/** Applies every part. The caller owns the transaction, so a failure anywhere undoes all of it. */
function applyContents(tx: Tx, actor: Actor, instanceId: number, contents: Contents, now: number) {
  for (const part of contents.sets) if (part.changes.length) applyChangeset(tx, actor, changesetRow(tx, instanceId, part.set.id)!, now, true);
  relink(tx, instanceId);
}

/** Runs `read` against the world as it would be after publication, and keeps nothing. */
function dryRun<T>(db: Tx | Db, instanceId: number, contents: Contents, now: number, read: (tx: Tx) => T): { value: T } | { problem: string } {
  let value: T | undefined;
  try {
    db.transaction((tx) => {
      applyContents(tx, PREVIEWER, instanceId, contents, now);
      value = read(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (error instanceof Rollback) return { value: value as T };
    if (error instanceof CrisisError) return { problem: error.message };
    throw error;
  }
  return { value: value as T };
}

const named = (c: ChangeRow) => {
  const d = JSON.parse(c.data) as { title?: string; name?: string };
  return `“${d.title ?? d.name ?? c.kind}”`;
};

/** Delegations (and the public) a set of rules would ever show something to. */
function audienceOf(rules: Disclosure[], delegations: number[]): Viewer[] {
  const later = Math.max(0, ...rules.map((r) => r.releaseAt ?? 0));
  const viewers: Viewer[] = [{ kind: "public" }, ...delegations.map((id): Viewer => ({ kind: "delegation", id }))];
  return viewers.filter((v) => ruleFor(rules, v, later) !== null);
}

export type Validation = { fingerprint: string; errors: string[]; warnings: string[] };

/** What stops publication, and what the Board should look at first. */
export function validatePackage(db: Db | Tx, p: Package, now = Date.now()): Validation {
  const contents = contentsOf(db, p);
  const errors: string[] = [];
  const warnings: string[] = [];
  const instance = theInstance(db, p.instanceId);
  if (instance.status === "suspended") warnings.push("The crisis is suspended.");

  for (const part of contents.sets) {
    if (part.set.status !== "draft") errors.push(`The draft “${part.set.title}” has already been ${part.set.status}. Take it out of the package.`);
    else if (!part.own && !part.changes.length) errors.push(`The draft “${part.set.title}” changes nothing. Take it out or add to it.`);
  }
  if (!contents.responses.length && contents.sets.every((s) => !s.changes.length)) errors.push("The package is empty.");
  for (const response of contents.responses) {
    const row = documentRow(db, p.instanceId, response.documentId);
    if (!row?.submittedVersion || row.type !== "communique") errors.push("A reply answers something which is not a submitted communiqué.");
    else if (row.status === "withdrawn") errors.push(`A reply from ${response.fromName} answers a communiqué which has been withdrawn.`);
  }

  const delegations = roster(db).map((d) => d.id);
  const changes = contents.sets.flatMap((s) => s.changes).filter((c) => c.op !== "retire");
  for (const change of changes) {
    const rules = JSON.parse(change.disclosure) as Disclosure[];
    const data = JSON.parse(change.data) as { category?: string; byline?: string; marquee?: string; spotlight?: boolean; breaking?: boolean };
    const isPublic = rules.some((r) => r.audience === "public" && r.level !== "withheld");
    if (rules.some((r) => r.releaseAt !== undefined && r.releaseAt > now)) warnings.push(`${named(change)} has a delayed release: some readers receive it later.`);
    if (change.kind === "intelligence" && isPublic) warnings.push(`${named(change)} is an intelligence report released to the public and the projector.`);
    if (change.kind === "development" && isHeld(data)) warnings.push(`${named(change)} has not happened yet, so nobody is told of it.`);
    if (change.kind !== "publication") continue;
    if (data.category === "briefing" && isPublic) errors.push(`${named(change)} is a confidential briefing but is released to the public.`);
    if (data.category === "claim" && !data.byline?.trim()) errors.push(`${named(change)} is a national claim and needs a byline saying whose.`);
    if (!rules.length) warnings.push(`${named(change)} has no release rule: only the Board will see it.`);
    if ((data.marquee || data.spotlight || data.breaking) && !rules.some((r) => r.audience === "public" && r.level === "full"))
      warnings.push(`${named(change)} is marked for the projector but is not released to the public in full, so it will not appear there.`);
  }

  if (!errors.length) {
    const result = dryRun(db, p.instanceId, contents, now, (tx) => {
      const world = new Map(tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, p.instanceId), isNull(crisisEntity.retiredAt))).all().map((e) => [e.id, e]));
      return changes.flatMap((change) => {
        const places = (JSON.parse(change.data) as { locationIds?: string[] }).locationIds ?? [];
        const readers = audienceOf(JSON.parse(change.disclosure) as Disclosure[], delegations);
        const hidden = places.some((placeId) => {
          const place = world.get(placeId);
          return place && readers.some((v) => ruleFor(JSON.parse(place.disclosure) as Disclosure[], v, now) === null);
        });
        return hidden ? [`${named(change)} pins a place some of its readers have not been shown. The pin is left out for them.`] : [];
      });
    });
    if ("problem" in result) errors.push(result.problem);
    else warnings.push(...result.value);
  }
  return { fingerprint: fingerprintOf(contents), errors, warnings: [...new Set(warnings)] };
}

/**
 * Publishes inside a transaction already begun. The package, its schedule, the
 * world, the replies and the audit entry all change together.
 */
export function publishWithin(tx: Tx, actor: Actor, p: Package, expected: { fingerprint: string; acknowledged: string[] }, now: number): number {
  const check = validatePackage(tx, p, now);
  if (check.fingerprint !== expected.fingerprint) refuse("The package has changed since you read it. Nothing was published. Check it again.", 409);
  if (check.errors.length) refuse(`Nothing was published. ${check.errors.join(" ")}`);
  const unseen = check.warnings.filter((w) => !expected.acknowledged.includes(w));
  if (unseen.length) refuse(`Check these first, then confirm: ${unseen.join(" ")}`, 409);

  // Undated articles and developments take the fictional time of publication.
  const dated = Math.round(simulationTime(openInstance(tx, p.instanceId), now));
  for (const change of changesOf(tx, p.instanceId, p.changesetId)) {
    if (change.op !== "create" || (change.kind !== "publication" && change.kind !== "development")) continue;
    const data = JSON.parse(change.data) as { datedAt?: number };
    if (data.datedAt !== undefined) continue;
    tx.update(crisisChange)
      .set({ data: JSON.stringify({ ...data, datedAt: dated }) })
      .where(and(eq(crisisChange.instanceId, p.instanceId), eq(crisisChange.changesetId, p.changesetId), eq(crisisChange.entityId, change.entityId)))
      .run();
  }

  const contents = contentsOf(tx, p);
  applyContents(tx, actor, p.instanceId, contents, now);
  // An own draft with nothing in it is closed, so that it does not linger in the editors.
  tx.update(crisisChangeset)
    .set({ status: "discarded" })
    .where(and(eq(crisisChangeset.instanceId, p.instanceId), eq(crisisChangeset.id, p.changesetId), eq(crisisChangeset.status, "draft")))
    .run();
  for (const r of contents.responses)
    tx.insert(crisisResponse).values({ instanceId: p.instanceId, id: r.id, documentId: r.documentId, fromName: r.fromName, body: r.body, respondedBy: actor.name, at: now }).run();
  const world = theInstance(tx, p.instanceId).worldRevision;
  touch(tx, p, { status: "published", publishedBy: actor.name, publishedAt: now, worldRevision: world });
  tx.update(crisisSchedule)
    .set({ status: "published", reason: "", settledAt: now })
    .where(and(eq(crisisSchedule.instanceId, p.instanceId), eq(crisisSchedule.packageId, p.id), inArray(crisisSchedule.status, ["scheduled", "review"])))
    .run();
  audit(tx, actor, p.instanceId, "crisis.package_published", p.title, { packageId: p.id, fingerprint: check.fingerprint, worldRevision: world, acknowledged: check.warnings, replies: contents.responses.length });
  return world;
}

function scheduleRow(tx: Tx, instanceId: number, scheduleId: string, expectedRevision: number) {
  const row = tx.select().from(crisisSchedule).where(and(eq(crisisSchedule.instanceId, instanceId), eq(crisisSchedule.id, scheduleId))).get() ?? refuse("That event does not exist.", 404);
  if (row.status !== "scheduled" && row.status !== "review") refuse(`That event has already been ${row.status}.`, 409);
  if (row.revision !== expectedRevision) throw stale();
  return row;
}
export const thisSchedule = (s: Schedule) => and(eq(crisisSchedule.instanceId, s.instanceId), eq(crisisSchedule.id, s.id));
const setSchedule = (tx: Tx, s: Schedule, set: Partial<Schedule>) => tx.update(crisisSchedule).set({ ...set, revision: s.revision + 1 }).where(thisSchedule(s)).run();
const noApproval = { approvedHash: null, approvedBy: null, approvedAt: null, acknowledged: "[]" };

function checkTrigger(instance: Instance, trigger: Trigger, at: number | null, condition: string) {
  if (isTimed(trigger) && at === null) refuse("Set the time.");
  if (trigger === "conditional" && !condition) refuse("State the condition.");
}

export function publicationCommand(db: Db, actor: Actor, instanceId: number, command: PublicationCommand, now = Date.now()): { packageId?: string; published?: boolean } {
  return db.transaction(
    (tx) => {
      const instance = openInstance(tx, instanceId);
      const inner = tx as unknown as Db;
      const log = (action: string, subject: string, detail?: object) => audit(tx, actor, instanceId, `crisis.${action}`, subject, detail);
      switch (command.type) {
        case "package.create": {
          const changesetId = createChangeset(inner, actor, instanceId, { title: command.title, basis: "preparation" }, now);
          const packageId = randomUUID();
          tx.insert(crisisPackage).values({ instanceId, id: packageId, title: command.title, changesetId, createdBy: actor.name, createdAt: now }).run();
          log("package_created", command.title, { packageId });
          return { packageId };
        }
        case "package.rename": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          touch(tx, p, { title: command.title });
          return { packageId: p.id };
        }
        case "package.discard": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          tx.delete(crisisPackageDraft).where(and(eq(crisisPackageDraft.instanceId, instanceId), eq(crisisPackageDraft.packageId, p.id))).run();
          tx.update(crisisSchedule)
            .set({ status: "cancelled", reason: "The package was discarded.", settledAt: now })
            .where(and(eq(crisisSchedule.instanceId, instanceId), eq(crisisSchedule.packageId, p.id), inArray(crisisSchedule.status, ["scheduled", "review"])))
            .run();
          touch(tx, p, { status: "discarded" });
          tx.update(crisisChangeset).set({ status: "discarded" }).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.id, p.changesetId), eq(crisisChangeset.status, "draft"))).run();
          log("package_discarded", p.title, { packageId: p.id });
          return {};
        }
        case "package.publish": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          publishWithin(tx, actor, p, command, now);
          return { packageId: p.id, published: true };
        }
        case "item.save":
        case "item.retire":
        case "item.remove": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          const own = changesetRow(tx, instanceId, p.changesetId)!;
          if (command.type === "item.remove") removeChange(inner, actor, instanceId, own.id, own.revision, command.entityId);
          else {
            const live = command.entityId ? tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), eq(crisisEntity.id, command.entityId))).get() : undefined;
            if (command.type === "item.retire") {
              if (!live || (live.kind !== "publication" && live.kind !== "development")) refuse("That item does not exist.", 404);
              putChange(inner, actor, instanceId, own.id, own.revision, { op: "retire", entityId: command.entityId, kind: live!.kind });
            } else {
              // Saying nothing of who is told keeps what the package already says, not only what is live.
              const held = changesOf(tx, instanceId, own.id).find((c) => c.entityId === command.entityId);
              putChange(inner, actor, instanceId, own.id, own.revision, {
                op: live ? "update" : "create",
                entityId: command.entityId,
                kind: command.kind,
                data: command.data,
                disclosure: command.disclosure ?? (held && (JSON.parse(held.disclosure) as unknown)),
              });
            }
          }
          touch(tx, p);
          return { packageId: p.id };
        }
        case "draft.attach": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          const set = changesetRow(tx, instanceId, command.draftId);
          if (!set || set.status !== "draft") refuse("That draft is not open.", 404);
          if (packageHolding(tx, instanceId, command.draftId) !== null) refuse("That draft is already in a package.", 409);
          const position = attachedTo(tx, p).reduce((n, a) => Math.max(n, a.position + 1), 0);
          tx.insert(crisisPackageDraft).values({ instanceId, packageId: p.id, changesetId: command.draftId, position }).run();
          touch(tx, p);
          log("package_draft_added", p.title, { packageId: p.id, changesetId: command.draftId });
          return { packageId: p.id };
        }
        case "draft.detach": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          const removed = tx
            .delete(crisisPackageDraft)
            .where(and(eq(crisisPackageDraft.instanceId, instanceId), eq(crisisPackageDraft.packageId, p.id), eq(crisisPackageDraft.changesetId, command.draftId)))
            .run().changes;
          if (!removed) refuse("That draft is not in this package.", 404);
          touch(tx, p);
          log("package_draft_removed", p.title, { packageId: p.id, changesetId: command.draftId });
          return { packageId: p.id };
        }
        case "response.add": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          const row = documentRow(tx, instanceId, command.documentId);
          if (!row?.submittedVersion || row.type !== "communique" || row.status === "withdrawn") refuse("Only a submitted communiqué takes a reply.");
          tx.insert(crisisPackageResponse).values({ instanceId, id: randomUUID(), packageId: p.id, documentId: command.documentId, fromName: command.fromName, body: command.body }).run();
          touch(tx, p);
          return { packageId: p.id };
        }
        case "response.remove": {
          const p = openPackage(tx, instanceId, command.packageId, command.expectedRevision);
          const removed = tx
            .delete(crisisPackageResponse)
            .where(and(eq(crisisPackageResponse.instanceId, instanceId), eq(crisisPackageResponse.packageId, p.id), eq(crisisPackageResponse.id, command.responseId)))
            .run().changes;
          if (!removed) refuse("That reply has already been removed.", 404);
          touch(tx, p);
          return { packageId: p.id };
        }
        case "schedule.create": {
          const p = openPackage(tx, instanceId, command.packageId);
          checkTrigger(instance, command.trigger, command.at, command.condition);
          const open = tx.select().from(crisisSchedule).where(and(eq(crisisSchedule.instanceId, instanceId), eq(crisisSchedule.packageId, p.id), inArray(crisisSchedule.status, ["scheduled", "review"]))).get();
          if (open) refuse("That package is already scheduled. Reschedule or cancel that event.", 409);
          if (command.eventEntityId) {
            const event = tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), eq(crisisEntity.id, command.eventEntityId))).get();
            if (!event || event.kind !== "event" || event.retiredAt) refuse("That scenario event does not exist.", 404);
          }
          tx.insert(crisisSchedule)
            .values({
              instanceId,
              id: randomUUID(),
              packageId: p.id,
              title: command.title,
              trigger: command.trigger,
              at: isTimed(command.trigger) ? command.at : null,
              condition: command.trigger === "conditional" ? command.condition : "",
              eventEntityId: command.eventEntityId,
              createdBy: actor.name,
              createdAt: now,
            })
            .run();
          log("event_scheduled", command.title, { packageId: p.id, trigger: command.trigger, at: command.at });
          return { packageId: p.id };
        }
        case "schedule.update": {
          const s = scheduleRow(tx, instanceId, command.scheduleId, command.expectedRevision);
          checkTrigger(instance, command.trigger, command.at, command.condition);
          // A change to when or whether it happens is approved afresh.
          setSchedule(tx, s, {
            ...noApproval,
            title: command.title,
            trigger: command.trigger,
            at: isTimed(command.trigger) ? command.at : null,
            condition: command.trigger === "conditional" ? command.condition : "",
            enabled: command.enabled,
            status: "scheduled",
            reason: "",
          });
          log("event_rescheduled", command.title, { scheduleId: s.id, from: { trigger: s.trigger, at: s.at, enabled: s.enabled }, to: { trigger: command.trigger, at: command.at, enabled: command.enabled } });
          return { packageId: s.packageId };
        }
        case "schedule.approve": {
          const s = scheduleRow(tx, instanceId, command.scheduleId, command.expectedRevision);
          if (!isTimed(s.trigger)) refuse("Only a timed event can be approved to publish by itself. Others are published from review.");
          if (s.status !== "scheduled") refuse("It is waiting for review. Publish it, or set a new time first.");
          if (!s.enabled) refuse("Enable it first.");
          const reached = s.trigger === "conference_time" ? now : simulationTime(instance, now);
          if (s.at! <= reached) refuse("That time has already passed. Set a later one, or publish it yourself.");
          const p = openPackage(tx, instanceId, s.packageId);
          const check = validatePackage(tx, p, now);
          if (check.fingerprint !== command.fingerprint) refuse("The package has changed since you read it. Check it again.", 409);
          if (check.errors.length) refuse(`It cannot be approved as it stands. ${check.errors.join(" ")}`);
          const unseen = check.warnings.filter((w) => !command.acknowledged.includes(w));
          if (unseen.length) refuse(`Check these first, then confirm: ${unseen.join(" ")}`, 409);
          setSchedule(tx, s, { approvedHash: check.fingerprint, approvedBy: actor.id, approvedAt: now, acknowledged: JSON.stringify(check.warnings) });
          log("event_preapproved", s.title, { scheduleId: s.id, fingerprint: check.fingerprint, at: s.at, trigger: s.trigger });
          return { packageId: s.packageId };
        }
        case "schedule.revoke": {
          const s = scheduleRow(tx, instanceId, command.scheduleId, command.expectedRevision);
          setSchedule(tx, s, noApproval);
          log("event_approval_withdrawn", s.title, { scheduleId: s.id });
          return { packageId: s.packageId };
        }
        case "schedule.met": {
          const s = scheduleRow(tx, instanceId, command.scheduleId, command.expectedRevision);
          if (isTimed(s.trigger)) refuse("That event waits for a time.");
          setSchedule(tx, s, { status: "review", reason: s.trigger === "conditional" ? `${actor.name} recorded the condition as met.` : `${actor.name} sent it to review.` });
          log("event_to_review", s.title, { scheduleId: s.id });
          return { packageId: s.packageId };
        }
        case "schedule.cancel": {
          // Cancelling is never refused as stale: it may be urgent.
          const s = tx.select().from(crisisSchedule).where(and(eq(crisisSchedule.instanceId, instanceId), eq(crisisSchedule.id, command.scheduleId))).get() ?? refuse("That event does not exist.", 404);
          if (s.status === "published") refuse("It has already been published.", 409);
          if (s.status === "cancelled") return { packageId: s.packageId };
          setSchedule(tx, s, { ...noApproval, status: "cancelled", reason: `Cancelled by ${actor.name}.`, settledAt: now });
          log("event_cancelled", s.title, { scheduleId: s.id });
          return { packageId: s.packageId };
        }
      }
    },
    { behavior: "immediate" },
  );
}

export type PreviewItem = Item & { mark: "new" | "changed" };
export type Preview = { problem: string | null; items: PreviewItem[]; withdrawn: string[]; replies: { fromName: string; body: string }[] };

/** What one audience would newly receive. `viewer` null is the Board. */
export function previewPackage(db: Db, instanceId: number, packageId: string, viewer: Viewer | null, now = Date.now()): Preview {
  return db.transaction((tx) => {
    const p = openPackage(tx, instanceId, packageId);
    const contents = contentsOf(tx, p);
    const see = (t: Tx) => (viewer ? worldFor(t, instanceId, viewer, now) : boardWorld(t, instanceId));
    const replies = contents.responses.flatMap((r) => {
      const row = documentRow(tx, instanceId, r.documentId);
      if (!row) return [];
      if (viewer) {
        const sent = versionsOf(tx, instanceId, row.id).find((v) => v.number === row.submittedVersion);
        if (viewer.kind === "public" || (row.delegationId !== viewer.id && !(sent && metaOf(sent).partyIds.includes(viewer.id)))) return [];
      }
      return [{ fromName: r.fromName, body: r.body }];
    });
    if (contents.sets.some((s) => s.set.status !== "draft")) return { problem: "A draft in this package has already been settled.", items: [], withdrawn: [], replies };
    const before = new Map(see(tx).map((i) => [i.id, JSON.stringify(i)]));
    const result = dryRun(tx, instanceId, contents, now, see);
    if ("problem" in result) return { problem: result.problem, items: [], withdrawn: [], replies };
    const after = new Set(result.value.map((i) => i.id));
    return {
      problem: null,
      items: result.value.flatMap((i): PreviewItem[] => {
        const was = before.get(i.id);
        return was === JSON.stringify(i) ? [] : [{ ...i, mark: was === undefined ? "new" : "changed" }];
      }),
      withdrawn: [...before].flatMap(([id, json]) => (after.has(id) ? [] : [(JSON.parse(json) as Item).title])),
      replies,
    };
  });
}

/** The running live crisis comes before a rehearsal, as in the World Editor. */
export function deskInstance(db: Reader): Instance | null {
  const all = db.select().from(crisisInstance).orderBy(desc(crisisInstance.id)).all();
  const unfinished = all.filter((i) => i.status !== "concluded");
  return unfinished.find((i) => i.mode === "live") ?? unfinished[0] ?? all[0] ?? null;
}

export function publicationDesk(db: Db, now = Date.now()) {
  return db.transaction((tx) => {
    const c = deskInstance(tx);
    if (!c) return null;
    const instanceId = c.id;
    const entities = tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), isNull(crisisEntity.retiredAt))).orderBy(asc(crisisEntity.id)).all();
    const parsed = entities.map((e) => ({ id: e.id, kind: e.kind, data: JSON.parse(e.data) as Record<string, unknown>, disclosure: JSON.parse(e.disclosure) as Disclosure[] }));
    const titles = (rows: ChangeRow[]) => rows.map((x) => ({ entityId: x.entityId, op: x.op, kind: x.kind as Kind, data: JSON.parse(x.data) as Record<string, unknown>, disclosure: JSON.parse(x.disclosure) as Disclosure[] }));
    const packages = tx.select().from(crisisPackage).where(eq(crisisPackage.instanceId, instanceId)).orderBy(desc(crisisPackage.createdAt), asc(crisisPackage.id)).all();
    const schedules = tx.select().from(crisisSchedule).where(eq(crisisSchedule.instanceId, instanceId)).orderBy(asc(crisisSchedule.createdAt), asc(crisisSchedule.id)).all();
    const checks = new Map(packages.filter((p) => p.status === "draft" && c.status !== "concluded").map((p) => [p.id, validatePackage(tx, p, now)]));
    const published = (p: Package) => {
      const ids = [...attachedTo(tx, p).map((a) => a.changesetId), p.changesetId];
      return tx
        .select()
        .from(crisisRevision)
        .where(and(eq(crisisRevision.instanceId, instanceId), inArray(crisisRevision.changesetId, ids)))
        .all()
        .map((r) => {
          const data = JSON.parse(r.data) as { title?: string; name?: string };
          return { entityId: r.entityId, revision: r.revision, title: data.title ?? data.name ?? r.kind, retired: r.retired };
        });
    };
    return {
      now,
      instanceId,
      title: c.title,
      rehearsal: c.mode === "rehearsal",
      status: c.status,
      simulation: { time: simulationTime(c, now), rate: c.simRate, running: c.simRunning },
      packages: packages
        .filter((p) => p.status !== "discarded")
        .map((p) => ({
          id: p.id,
          title: p.title,
          status: p.status,
          revision: p.revision,
          createdBy: p.createdBy,
          publishedBy: p.publishedBy,
          publishedAt: p.publishedAt,
          validation: checks.get(p.id) ?? null,
          items: p.status === "draft" ? titles(changesOf(tx, instanceId, p.changesetId)) : [],
          attached: attachedTo(tx, p).map((a) => {
            const set = changesetRow(tx, instanceId, a.changesetId)!;
            return { id: set.id, title: set.title, basis: set.basis, changes: titles(changesOf(tx, instanceId, set.id)) };
          }),
          responses: responsesOf(tx, p).map((r) => ({ id: r.id, documentId: r.documentId, fromName: r.fromName, body: r.body })),
          published: p.status === "published" ? published(p) : [],
        })),
      schedules: schedules.map((s) => ({
        id: s.id,
        packageId: s.packageId,
        title: s.title,
        trigger: s.trigger,
        at: s.at,
        condition: s.condition,
        enabled: s.enabled,
        status: s.status as ScheduleStatus,
        reason: s.reason,
        revision: s.revision,
        approvedAt: s.approvedAt,
        /** Approved, but the content has been edited since. */
        lapsed: s.approvedHash !== null && checks.has(s.packageId) && checks.get(s.packageId)!.fingerprint !== s.approvedHash,
        eventEntityId: s.eventEntityId,
        settledAt: s.settledAt,
      })),
      drafts: tx
        .select()
        .from(crisisChangeset)
        .where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.status, "draft")))
        .orderBy(asc(crisisChangeset.createdAt))
        .all()
        .filter((d) => packageHolding(tx, instanceId, d.id) === null)
        .map((d) => ({ id: d.id, title: d.title, basis: d.basis })),
      delegations: roster(tx).map(({ id, name }) => ({ id, name })),
      places: parsed.filter((e) => e.kind === "geo_feature").map((e) => ({ id: e.id, name: String(e.data.name) })),
      /** For corrections, and for bringing about a held development. */
      live: parsed.filter((e) => e.kind === "publication" || e.kind === "development"),
      planned: parsed.filter((e) => e.kind === "event" && !schedules.some((s) => s.eventEntityId === e.id)).map((e) => ({ id: e.id, data: e.data })),
      communiques: documentsOf(tx, instanceId)
        .filter((d) => d.type === "communique" && d.status !== "withdrawn" && d.submittedVersion !== null)
        .map((d) => {
          const v = versionsOf(tx, instanceId, d.id).find((x) => x.number === d.submittedVersion)!;
          return { id: d.id, title: v.title, addressee: metaOf(v).addressee, from: roster(tx).find((r) => r.id === d.delegationId)?.name ?? "Removed delegation" };
        }),
    };
  });
}
export type Desk = NonNullable<ReturnType<typeof publicationDesk>>;
export type PackageView = Desk["packages"][number];
export type ScheduleView = Desk["schedules"][number];
