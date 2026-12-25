/**
 * The Board's World Editor: what it is shown, and the commands it sends. A draft
 * is previewed by really applying it inside a transaction that is then thrown
 * away, so the preview is filtered by exactly the code that will serve it.
 */
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { id as uuid, KINDS, type Disclosure, type Kind } from "../../lib/crisis/types";
import type { Item } from "../../lib/crisis/views";
import type { Viewer } from "../../lib/crisis/visibility";
import type { Db } from "../db/client";
import { crisisChange, crisisChangeset, crisisDraftStep, crisisEntity, crisisInstance } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import type { Actor } from "../proceedings";
import { applyChangeset, commitChangeset, createChangeset, discardChangeset, putChange, removeChange, restoreRevision, revisionsOf, undoDraft, type Tx } from "./changes";
import { CrisisError } from "./errors";
import { boardWorld, worldFor } from "./view";

export type EditorObject = { id: string; kind: Kind; delegationId: number | null; revision: number; data: Record<string, unknown>; disclosure: Disclosure[] };

const PREVIEWER: Actor = { id: 0, name: "Preview" };
class Rollback extends Error {}

/** Runs `read` against the world as it would be after the draft, and keeps nothing. */
function withDraft<T>(db: Db, instanceId: number, changesetId: string | null, now: number, read: (tx: Tx) => T): { value: T; problem: string | null } {
  if (changesetId) {
    let value: T | undefined;
    try {
      db.transaction(
        (tx) => {
          const set = tx.select().from(crisisChangeset).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.id, changesetId))).get();
          const any = set?.status === "draft" && tx.select().from(crisisChange).where(and(eq(crisisChange.instanceId, instanceId), eq(crisisChange.changesetId, changesetId))).limit(1).get();
          if (set && any) applyChangeset(tx, PREVIEWER, set, now);
          value = read(tx);
          throw new Rollback();
        },
        { behavior: "immediate" },
      );
    } catch (error) {
      if (error instanceof Rollback) return { value: value as T, problem: null };
      if (!(error instanceof CrisisError)) throw error;
      // The draft cannot be published as it stands: say why, and show the live world.
      return { value: db.transaction(read), problem: error.message };
    }
  }
  return { value: db.transaction(read), problem: null };
}

/** `as`: "public", a delegation number, or nothing for the Board's own sight. */
export function editorPage(db: Db, options: { as?: string | null; draft?: string | null } = {}, now = Date.now()) {
  const as = options.as ?? "";
  const viewer: Viewer | null = as === "public" ? { kind: "public" } : /^[1-9]\d{0,8}$/.test(as) ? { kind: "delegation", id: Number(as) } : null;
  const instances = db.select().from(crisisInstance).orderBy(desc(crisisInstance.id)).all();
  const unfinished = instances.filter((i) => i.status !== "concluded");
  // As on Crisis Administration: a running live crisis comes before a rehearsal.
  const c = unfinished.find((i) => i.mode === "live") ?? unfinished[0] ?? instances[0] ?? null;

  const drafts = !c
    ? []
    : db
        .select()
        .from(crisisChangeset)
        .where(and(eq(crisisChangeset.instanceId, c.id), eq(crisisChangeset.status, "draft")))
        .orderBy(asc(crisisChangeset.createdAt))
        .all()
        .map((d) => ({
          id: d.id,
          title: d.title,
          basis: d.basis,
          revision: d.revision,
          createdBy: d.createdBy,
          undoable: db.select().from(crisisDraftStep).where(and(eq(crisisDraftStep.instanceId, c.id), eq(crisisDraftStep.changesetId, d.id))).all().length,
          changes: db
            .select()
            .from(crisisChange)
            .where(and(eq(crisisChange.instanceId, c.id), eq(crisisChange.changesetId, d.id)))
            .orderBy(asc(crisisChange.position))
            .all()
            .map((x) => {
              const data = JSON.parse(x.data) as { name?: string; title?: string };
              return { entityId: x.entityId, op: x.op, kind: x.kind, title: data.title ?? data.name ?? x.kind };
            }),
        }));
  const chosen = drafts.find((d) => d.id === options.draft)?.id ?? null;

  const { value, problem } = c
    ? withDraft(db, c.id, chosen, now, (tx) => ({
        // An audience that was asked for and not understood is shown nothing, never everything.
        items: as ? (viewer ? worldFor(tx, c.id, viewer, now) : []) : boardWorld(tx, c.id),
        objects: as
          ? []
          : tx
              .select()
              .from(crisisEntity)
              .where(and(eq(crisisEntity.instanceId, c.id), isNull(crisisEntity.retiredAt)))
              .orderBy(asc(crisisEntity.kind), asc(crisisEntity.id))
              .all()
              .map((e): EditorObject => ({ id: e.id, kind: e.kind, delegationId: e.delegationId, revision: e.revision, data: JSON.parse(e.data), disclosure: JSON.parse(e.disclosure) })),
      }))
    : { value: { items: [] as Item[], objects: [] as EditorObject[] }, problem: null };

  return {
    title: c?.title ?? null,
    rehearsal: c?.mode === "rehearsal",
    instanceId: c?.id ?? null,
    closed: c?.status === "concluded",
    delegations: db.select({ id: delegation.id, name: delegation.name }).from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.name)).all(),
    drafts,
    draftId: chosen,
    problem,
    ...value,
  };
}
export type EditorPage = ReturnType<typeof editorPage>;

export function history(db: Db, instanceId: number, entityId: string) {
  return revisionsOf(db, instanceId, entityId).map((r) => ({
    revision: r.revision,
    worldRevision: r.worldRevision,
    at: r.at,
    retired: r.retired,
    data: JSON.parse(r.data) as Record<string, unknown>,
    disclosure: JSON.parse(r.disclosure) as Disclosure[],
  }));
}
export type History = ReturnType<typeof history>;

const instanceId = z.number().int().positive();
const target = { instanceId, draftId: uuid, expectedRevision: z.number().int().positive() };
export const EditorCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("draft.create"), instanceId, title: z.string(), basis: z.enum(["preparation", "correction"]), reason: z.string().max(2000).default("") }),
  z.strictObject({ type: z.literal("draft.put"), ...target, change: z.strictObject({ op: z.enum(["create", "update", "retire"]), entityId: uuid.optional(), kind: z.enum(KINDS), delegationId: z.number().int().positive().nullish(), data: z.unknown().optional(), disclosure: z.unknown().optional() }) }),
  z.strictObject({ type: z.literal("draft.remove"), ...target, entityId: uuid }),
  z.strictObject({ type: z.literal("draft.undo"), ...target }),
  z.strictObject({ type: z.literal("draft.restore"), ...target, entityId: uuid, revision: z.number().int().positive() }),
  z.strictObject({ type: z.literal("draft.publish"), ...target }),
  z.strictObject({ type: z.literal("draft.discard"), ...target }),
]);
export type EditorCommand = z.output<typeof EditorCommand>;

/** Returns the draft to stay on, and whether the live world changed. */
export function edit(db: Db, actor: Actor, command: EditorCommand, now = Date.now()): { draft: string | null; published: boolean } {
  if (command.type === "draft.create") {
    const { instanceId: instance, title, basis, reason } = command;
    return { draft: createChangeset(db, actor, instance, { title, basis, reason }, now), published: false };
  }
  const args = [db, actor, command.instanceId, command.draftId, command.expectedRevision] as const;
  switch (command.type) {
    case "draft.put":
      putChange(...args, command.change);
      break;
    case "draft.remove":
      removeChange(...args, command.entityId);
      break;
    case "draft.undo":
      undoDraft(...args);
      break;
    case "draft.restore":
      restoreRevision(...args, command.entityId, command.revision);
      break;
    case "draft.publish":
      commitChangeset(...args, now);
      return { draft: null, published: true };
    case "draft.discard":
      discardChangeset(...args);
      return { draft: null, published: false };
  }
  return { draft: command.draftId, published: false };
}
