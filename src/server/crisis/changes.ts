/**
 * The one way the live world changes: a draft changeset, committed in one
 * immediate transaction with its revision history and audit entry.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { DATA, Disclosures, EFFECTS, id as uuid, isHeld, KINDS, references, SINGLE_KINDS, type Data, type Disclosure, type Kind } from "../../lib/crisis/types";
import { NO_CONSEQUENCE, OUTCOMES, type Outcome } from "../../lib/crisis/adjudication";
import { isNationKind } from "../../lib/crisis/indicators";
import { registryProblem } from "../../lib/crisis/registry";
import { geometryProblem, type Shape } from "../../lib/geo/validate";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { crisisChange, crisisChangeset, crisisAttachment, crisisDraftStep, crisisEntity, crisisInstance, crisisLink, crisisPackage, crisisPackageDraft, crisisRevision } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import type { Actor } from "../proceedings";
import { CrisisError, refuse, stale } from "./errors";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Reader = Pick<Db, "select">;

export const ChangeInput = z.strictObject({
  op: z.enum(["create", "update", "retire"]),
  /** Absent for a new object unless the caller chooses its identifier. */
  entityId: uuid.optional(),
  kind: z.enum(KINDS),
  delegationId: z.number().int().positive().nullish(),
  data: z.unknown().optional(),
  disclosure: z.unknown().optional(),
});
export type ChangeInput = z.input<typeof ChangeInput>;

export type Checked = { kind: Kind; delegationId: number | null; data: Record<string, unknown>; disclosure: Disclosure[] };

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    refuse(`${issue.path.join(".") || "Value"}: ${issue.message}`);
  }
  return result.data as z.output<S>;
}

function checkDelegations(db: Reader, ids: number[]) {
  if (!ids.length) return;
  const found = db.select({ id: delegation.id }).from(delegation).where(and(inArray(delegation.id, ids), isNull(delegation.removedAt))).all();
  if (found.length !== new Set(ids).size) refuse("That names a delegation which is not on the roster.");
}

/** Validates the content of one object. Used by scenarios and by changesets alike. */
export function checkContent(db: Reader, kind: Kind, delegationId: number | null, data: unknown, disclosure: unknown): Checked {
  const checked = parse(DATA[kind], data) as Record<string, unknown>;
  const rules = parse(Disclosures, disclosure ?? []);
  if (kind === "national_profile" && !delegationId) refuse("A national profile belongs to a delegation.");
  if (kind === "intel_capability" && !delegationId) refuse("An intelligence capability belongs to a delegation.");
  if (isNationKind(kind) && !delegationId) refuse("An economy or domestic record belongs to a delegation.");
  for (const shape of [checked.geometry, ...rules.map((r) => r.shown?.geometry)]) {
    const problem = shape ? geometryProblem(shape as Shape) : null;
    if (problem) refuse(problem);
  }
  if (kind === "development" && rules.length && isHeld(checked)) refuse("A development that has not happened yet is not disclosed. Bring it about first, or remove the rule.");
  if (kind === "effect") {
    const { effect, geometry } = checked as Data<"effect">;
    const shapes: readonly string[] = EFFECTS[effect].shapes;
    if (!shapes.includes(geometry.type)) refuse(`${EFFECTS[effect].label} is drawn as ${shapes.join(" or ")}.`);
  }
  if (kind === "geo_feature") {
    const { form, controller, geometry } = checked as Data<"geo_feature">;
    if (form === "control" && (!controller || geometry.type !== "Polygon")) refuse("Territorial control is an area with a named holder.");
    if ((form === "region" || form === "area") && geometry.type !== "Polygon") refuse("A region or area needs an outline.");
  }
  checkDelegations(db, [...(delegationId ? [delegationId] : []), ...rules.flatMap((r) => r.delegations), ...((checked.parties as number[] | undefined) ?? []), ...((checked.accessIds as number[] | undefined) ?? [])]);
  return { kind, delegationId, data: checked, disclosure: rules };
}

export function theInstance(db: Reader, instanceId: number) {
  return db.select().from(crisisInstance).where(eq(crisisInstance.id, instanceId)).get() ?? refuse("That crisis does not exist.", 404);
}
function openInstance(db: Reader, instanceId: number) {
  const instance = theInstance(db, instanceId);
  if (instance.status === "concluded") refuse("That crisis has concluded. Its record is closed.");
  return instance;
}

const entityOf = (db: Reader, instanceId: number, entityId: string) =>
  db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), eq(crisisEntity.id, entityId))).get();

export const audit = (tx: Tx, actor: Actor, instanceId: number, action: string, subject?: string, detail?: object) =>
  recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action, subject, detail: { instanceId, ...detail } });

type Changeset = typeof crisisChangeset.$inferSelect;

function draft(db: Reader, instanceId: number, changesetId: string, expectedRevision: number): Changeset {
  const row =
    db.select().from(crisisChangeset).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.id, changesetId))).get() ??
    refuse("That draft does not exist.", 404);
  if (row.status !== "draft") refuse(`That draft has already been ${row.status}.`);
  if (row.revision !== expectedRevision) throw stale();
  return row;
}
const bump = (tx: Tx, set: Changeset) =>
  tx.update(crisisChangeset).set({ revision: set.revision + 1 }).where(and(eq(crisisChangeset.instanceId, set.instanceId), eq(crisisChangeset.id, set.id))).run();

export const NewChangeset = z.strictObject({
  title: z.string().trim().min(1).max(200),
  basis: z.enum(["preparation", "event", "adjudication", "correction"]),
  basisEntityId: uuid.optional(),
  reason: z.string().max(2000).default(""),
});

export function createChangeset(db: Db, actor: Actor, instanceId: number, input: z.input<typeof NewChangeset>, now = Date.now()): string {
  const set = parse(NewChangeset, input);
  return db.transaction(
    (tx) => {
      openInstance(tx, instanceId);
      if (set.basis === "correction" && !set.reason.trim()) refuse("A correction needs a reason.");
      if (set.basis === "event" || set.basis === "adjudication") {
        const source = set.basisEntityId ? entityOf(tx, instanceId, set.basisEntityId) : undefined;
        if (!source || source.kind !== set.basis || source.retiredAt) refuse(`Name the ${set.basis} this follows from.`);
      }
      const id = randomUUID();
      tx.insert(crisisChangeset).values({ instanceId, id, ...set, createdBy: actor.name, createdAt: now }).run();
      audit(tx, actor, instanceId, "crisis.draft_created", set.title, { changesetId: id, basis: set.basis });
      return id;
    },
    { behavior: "immediate" },
  );
}

type ChangeRow = typeof crisisChange.$inferSelect;
const ofDraft = (instanceId: number, changesetId: string) => and(eq(crisisChange.instanceId, instanceId), eq(crisisChange.changesetId, changesetId));
const stepsOf = (instanceId: number, changesetId: string) => and(eq(crisisDraftStep.instanceId, instanceId), eq(crisisDraftStep.changesetId, changesetId));

/** What the draft held for an object before this edit: a change, or nothing. */
function journal(tx: Tx, instanceId: number, changesetId: string, entityId: string, before: ChangeRow | undefined) {
  const last = tx.select({ seq: crisisDraftStep.seq }).from(crisisDraftStep).where(stepsOf(instanceId, changesetId)).orderBy(desc(crisisDraftStep.seq)).limit(1).get();
  tx.insert(crisisDraftStep).values({ instanceId, changesetId, seq: (last?.seq ?? 0) + 1, entityId, before: before ? JSON.stringify(before) : null }).run();
}

/** Takes one object's change out of a draft. */
export function removeChange(db: Db, actor: Actor, instanceId: number, changesetId: string, expectedRevision: number, entityId: string) {
  db.transaction(
    (tx) => {
      openInstance(tx, instanceId);
      const set = draft(tx, instanceId, changesetId, expectedRevision);
      const where = and(ofDraft(instanceId, changesetId), eq(crisisChange.entityId, entityId));
      const before = tx.select().from(crisisChange).where(where).get() ?? refuse("The draft does not change that object.", 404);
      journal(tx, instanceId, changesetId, entityId, before);
      tx.delete(crisisChange).where(where).run();
      bump(tx, set);
    },
    { behavior: "immediate" },
  );
}

/** Steps the draft back by one edit. Published revisions are never undone this way. */
export function undoDraft(db: Db, actor: Actor, instanceId: number, changesetId: string, expectedRevision: number) {
  db.transaction(
    (tx) => {
      openInstance(tx, instanceId);
      const set = draft(tx, instanceId, changesetId, expectedRevision);
      const step = tx.select().from(crisisDraftStep).where(stepsOf(instanceId, changesetId)).orderBy(desc(crisisDraftStep.seq)).limit(1).get() ?? refuse("There is nothing to undo.");
      tx.delete(crisisChange).where(and(ofDraft(instanceId, changesetId), eq(crisisChange.entityId, step.entityId))).run();
      if (step.before) tx.insert(crisisChange).values(JSON.parse(step.before) as ChangeRow).run();
      tx.delete(crisisDraftStep).where(and(stepsOf(instanceId, changesetId), eq(crisisDraftStep.seq, step.seq))).run();
      bump(tx, set);
    },
    { behavior: "immediate" },
  );
}

export const revisionsOf = (db: Reader, instanceId: number, entityId: string) =>
  db.select().from(crisisRevision).where(and(eq(crisisRevision.instanceId, instanceId), eq(crisisRevision.entityId, entityId))).orderBy(desc(crisisRevision.revision)).all();

/** Puts an earlier published state back into a draft. History itself is never rewritten. */
export function restoreRevision(db: Db, actor: Actor, instanceId: number, changesetId: string, expectedRevision: number, entityId: string, revision: number) {
  const past = revisionsOf(db, instanceId, entityId).find((r) => r.revision === revision) ?? refuse("There is no such revision.", 404);
  if (past.retired) refuse("That revision is the retirement. Choose the state before it.");
  const live = entityOf(db, instanceId, entityId);
  const content = { kind: past.kind, delegationId: past.delegationId, data: JSON.parse(past.data) as unknown, disclosure: JSON.parse(past.disclosure) as unknown };
  // A retired object stays retired: its old state comes back as a new object.
  return putChange(db, actor, instanceId, changesetId, expectedRevision, live && !live.retiredAt ? { op: "update", entityId, ...content } : { op: "create", ...content });
}

/** Adds or replaces the draft's change to one object. The live world is not touched. */
export function putChange(db: Db, actor: Actor, instanceId: number, changesetId: string, expectedRevision: number, input: ChangeInput): string {
  const change = parse(ChangeInput, input);
  return db.transaction(
    (tx) => {
      openInstance(tx, instanceId);
      const set = draft(tx, instanceId, changesetId, expectedRevision);
      const entityId = change.entityId ?? (change.op === "create" ? randomUUID() : refuse("Say which object to change."));
      const live = entityOf(tx, instanceId, entityId);
      if (change.op === "create" && live) refuse("That object already exists.");
      if (change.op !== "create" && (!live || live.retiredAt)) refuse("That object does not exist, or has been retired.");
      if (live && live.kind !== change.kind) refuse("An object does not change its kind.");
      // Whatever an update leaves unsaid stays as it is now.
      // A retirement carries the object as it stands. It is not checked against the roster,
      // so that what belonged to a removed delegation can still be retired.
      const content: Checked =
        change.op === "retire"
          ? { kind: change.kind, delegationId: live!.delegationId, data: JSON.parse(live!.data), disclosure: JSON.parse(live!.disclosure) }
          : checkContent(
              tx,
              change.kind,
              change.delegationId === undefined ? (live?.delegationId ?? null) : change.delegationId,
              change.data === undefined ? JSON.parse(live?.data ?? "null") : change.data,
              change.disclosure === undefined ? JSON.parse(live?.disclosure ?? "[]") : change.disclosure,
            );
      const existing = tx.select().from(crisisChange).where(and(eq(crisisChange.instanceId, instanceId), eq(crisisChange.changesetId, changesetId))).all();
      const before = existing.find((c) => c.entityId === entityId);
      const row = {
        op: change.op,
        kind: change.kind,
        delegationId: content.delegationId,
        baseRevision: live?.revision ?? null,
        data: JSON.stringify(content.data),
        disclosure: JSON.stringify(content.disclosure),
      };
      journal(tx, instanceId, changesetId, entityId, before);
      tx.insert(crisisChange)
        .values({ instanceId, changesetId, entityId, position: before?.position ?? existing.reduce((n, c) => Math.max(n, c.position + 1), 0), ...row })
        .onConflictDoUpdate({ target: [crisisChange.instanceId, crisisChange.changesetId, crisisChange.entityId], set: row })
        .run();
      bump(tx, set);
      return entityId;
    },
    { behavior: "immediate" },
  );
}

/** The open publication package which holds a draft, if one does. */
export function packageHolding(db: Reader, instanceId: number, changesetId: string): string | null {
  const own = db.select({ title: crisisPackage.title }).from(crisisPackage).where(and(eq(crisisPackage.instanceId, instanceId), eq(crisisPackage.changesetId, changesetId), eq(crisisPackage.status, "draft"))).get();
  if (own) return own.title;
  const taken = db
    .select({ title: crisisPackage.title })
    .from(crisisPackageDraft)
    .innerJoin(crisisPackage, and(eq(crisisPackage.instanceId, crisisPackageDraft.instanceId), eq(crisisPackage.id, crisisPackageDraft.packageId)))
    .where(and(eq(crisisPackageDraft.instanceId, instanceId), eq(crisisPackageDraft.changesetId, changesetId), eq(crisisPackage.status, "draft")))
    .get();
  return taken?.title ?? null;
}
const notPackaged = (db: Reader, instanceId: number, changesetId: string) => {
  const holder = packageHolding(db, instanceId, changesetId);
  if (holder !== null) refuse(`That draft is part of the publication package “${holder}”. Publish or release it from the Publication Desk.`);
};

export function discardChangeset(db: Db, actor: Actor, instanceId: number, changesetId: string, expectedRevision: number) {
  db.transaction(
    (tx) => {
      const set = draft(tx, instanceId, changesetId, expectedRevision);
      notPackaged(tx, instanceId, changesetId);
      tx.update(crisisChangeset).set({ status: "discarded", revision: set.revision + 1 }).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.id, changesetId))).run();
      audit(tx, actor, instanceId, "crisis.draft_discarded", set.title, { changesetId });
    },
    { behavior: "immediate" },
  );
}

/** Refuses a world in which a live object points at something missing, retired, of the wrong kind, or in a circle. */
export function relink(tx: Tx, instanceId: number) {
  const live = tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), isNull(crisisEntity.retiredAt))).all();
  const records = live.map((e) => ({ id: e.id, kind: e.kind, delegationId: e.delegationId, data: JSON.parse(e.data) as unknown }));
  const byId = new Map(records.map((e) => [e.id, e]));
  const links: (typeof crisisLink.$inferInsert)[] = [];
  const files = new Set(tx.select({ id: crisisAttachment.id }).from(crisisAttachment).where(and(eq(crisisAttachment.instanceId, instanceId), isNull(crisisAttachment.delegationId))).all().map((f) => f.id));
  for (const entity of records)
    if (((entity.data as { attachmentIds?: string[] }).attachmentIds ?? []).some((f) => !files.has(f))) refuse("A report names an attachment which this crisis does not hold.");
  for (const entity of records)
    for (const ref of references(entity.kind, entity.data)) {
      const target = byId.get(ref.to);
      if (ref.to === entity.id && ref.relation !== "related") refuse("A record cannot refer to itself.");
      if (!target || !ref.kinds.includes(target.kind)) refuse(`A ${entity.kind.replace("_", " ")} refers to something that is not there to be referred to.`);
      links.push({ instanceId, fromId: entity.id, toId: ref.to, relation: ref.relation });
    }
  const problem = registryProblem(records);
  if (problem) refuse(problem);
  tx.delete(crisisLink).where(eq(crisisLink.instanceId, instanceId)).run();
  for (const link of links) tx.insert(crisisLink).values(link).run();
}

/**
 * Applies a changeset inside a transaction already begun. Any failure rolls all
 * of it back. `linkLater` is for several changesets applied together, which may
 * refer to one another: the caller must then call `relink` before committing.
 */
export function applyChangeset(tx: Tx, actor: Actor, set: Changeset, now: number, linkLater = false): number {
  const instance = openInstance(tx, set.instanceId);
  const changes = tx
    .select()
    .from(crisisChange)
    .where(and(eq(crisisChange.instanceId, set.instanceId), eq(crisisChange.changesetId, set.id)))
    .orderBy(asc(crisisChange.position))
    .all();
  if (!changes.length) refuse("That draft changes nothing.");
  // Consequences follow a recorded decision. The decision may have changed since the draft was started.
  if (set.basis === "adjudication") {
    const source = entityOf(tx, set.instanceId, set.basisEntityId!);
    if (!source || source.retiredAt) refuse("The decision this draft follows from has been retired.");
    const { outcome } = JSON.parse(source!.data) as { outcome: Outcome };
    if (NO_CONSEQUENCE.includes(outcome)) refuse(`The outcome recorded is “${OUTCOMES[outcome]}”. No consequence is published from it. Change the outcome or discard the draft.`);
  }
  const world = instance.worldRevision + 1;
  const applied: { id: string; op: string; kind: Kind; revision: number }[] = [];
  // Retirements first, so that a delegation's profile can be replaced in one changeset.
  for (const change of [...changes].sort((a, b) => Number(b.op === "retire") - Number(a.op === "retire"))) {
    const live = entityOf(tx, set.instanceId, change.entityId);
    if (change.op === "create" ? live : !live || live.retiredAt || live.revision !== change.baseRevision)
      throw new CrisisError("An object in this draft has changed since it was drafted. Nothing was published. Redraft that change.", 409);
    if (change.op !== "retire") checkContent(tx, change.kind, change.delegationId, JSON.parse(change.data), JSON.parse(change.disclosure));
    const revision = (live?.revision ?? 0) + 1;
    const values = { delegationId: change.delegationId, data: change.data, disclosure: change.disclosure, revision, retiredAt: change.op === "retire" ? now : null };
    if (SINGLE_KINDS.includes(change.kind) && change.op !== "retire") {
      const other = tx
        .select()
        .from(crisisEntity)
        .where(and(eq(crisisEntity.instanceId, set.instanceId), eq(crisisEntity.kind, change.kind), eq(crisisEntity.delegationId, change.delegationId!), isNull(crisisEntity.retiredAt)))
        .get();
      if (other && other.id !== change.entityId) refuse(`That delegation already has ${change.kind === "national_profile" ? "a national profile" : `an ${change.kind} record`.replace("an domestic", "a domestic")}.`);
    }
    if (live) tx.update(crisisEntity).set(values).where(and(eq(crisisEntity.instanceId, set.instanceId), eq(crisisEntity.id, change.entityId))).run();
    else tx.insert(crisisEntity).values({ instanceId: set.instanceId, id: change.entityId, kind: change.kind, ...values }).run();
    tx.insert(crisisRevision)
      .values({ instanceId: set.instanceId, entityId: change.entityId, revision, changesetId: set.id, worldRevision: world, kind: change.kind, delegationId: change.delegationId, data: change.data, disclosure: change.disclosure, retired: change.op === "retire", at: now })
      .run();
    applied.push({ id: change.entityId, op: change.op, kind: change.kind, revision });
  }
  if (!linkLater) relink(tx, set.instanceId);
  tx.update(crisisInstance).set({ worldRevision: world }).where(eq(crisisInstance.id, set.instanceId)).run();
  tx.update(crisisChangeset)
    .set({ status: "committed", revision: set.revision + 1, committedBy: actor.name, committedAt: now, worldRevision: world })
    .where(and(eq(crisisChangeset.instanceId, set.instanceId), eq(crisisChangeset.id, set.id)))
    .run();
  audit(tx, actor, set.instanceId, "crisis.world_changed", set.title, { changesetId: set.id, basis: set.basis, basisEntityId: set.basisEntityId ?? undefined, reason: set.reason || undefined, worldRevision: world, applied });
  return world;
}

export function commitChangeset(db: Db, actor: Actor, instanceId: number, changesetId: string, expectedRevision: number, now = Date.now()): number {
  return db.transaction(
    (tx) => {
      const set = draft(tx, instanceId, changesetId, expectedRevision);
      notPackaged(tx, instanceId, changesetId);
      return applyChangeset(tx, actor, set, now);
    },
    { behavior: "immediate" },
  );
}
