/** What was published, and who did what. Read only: a correction is a new revision made through a draft. */
import { and, desc, eq, like } from "drizzle-orm";
import type { Db } from "../db/client";
import { crisisChangeset, crisisEntity, crisisRevision } from "../db/crisis-schema";
import { auditEvent, delegation } from "../db/schema";
import { deskInstance } from "./publication";

export const ARCHIVE_PAGE = 100;

export function archive(db: Db, filter: { q?: string; before?: number } = {}) {
  const needle = (filter.q ?? "").trim().toLocaleLowerCase("en");
  return db.transaction((tx) => {
    const c = deskInstance(tx);
    if (!c) return { instanceId: null, closed: false, revisions: [], events: [], more: false };
    const sets = new Map(tx.select().from(crisisChangeset).where(eq(crisisChangeset.instanceId, c.id)).all().map((s) => [s.id, s]));
    const retired = new Set(tx.select({ id: crisisEntity.id, at: crisisEntity.retiredAt }).from(crisisEntity).where(eq(crisisEntity.instanceId, c.id)).all().flatMap((e) => (e.at === null ? [] : [e.id])));
    const nations = new Map(tx.select().from(delegation).all().map((d) => [d.id, d.name]));
    const matching = tx
      .select()
      .from(crisisRevision)
      .where(eq(crisisRevision.instanceId, c.id))
      .orderBy(desc(crisisRevision.worldRevision), crisisRevision.entityId)
      .all()
      .map((r) => {
        const data = JSON.parse(r.data) as Record<string, unknown>;
        const set = sets.get(r.changesetId);
        return {
          entityId: r.entityId,
          revision: r.revision,
          worldRevision: r.worldRevision,
          at: r.at,
          kind: r.kind.replaceAll("_", " "),
          title: String(data.title ?? data.name ?? r.kind),
          nation: r.delegationId === null ? "" : (nations.get(r.delegationId) ?? ""),
          retired: r.retired,
          nowRetired: retired.has(r.entityId),
          change: set?.title ?? "",
          basis: set?.basis ?? "",
          reason: set?.reason ?? "",
          by: set?.committedBy ?? "",
          data,
        };
      })
      .filter((r) => (filter.before === undefined || r.worldRevision < filter.before) && (!needle || [r.title, r.kind, r.nation, r.change, r.by].join(" ").toLocaleLowerCase("en").includes(needle)));
    const events = tx
      .select()
      .from(auditEvent)
      .where(and(like(auditEvent.action, "crisis.%")))
      .orderBy(desc(auditEvent.id))
      .limit(ARCHIVE_PAGE)
      .all()
      .map((e) => ({ id: e.id, at: e.at.getTime(), actor: e.actorLabel, action: e.action.slice(7).replaceAll("_", " "), subject: e.subject ?? "" }))
      .filter((e) => !needle || [e.actor, e.action, e.subject].join(" ").toLocaleLowerCase("en").includes(needle));
    // A page ends between world revisions, so that "earlier" never skips part of one.
    let end = Math.min(ARCHIVE_PAGE, matching.length);
    while (end < matching.length && matching[end]!.worldRevision === matching[end - 1]!.worldRevision) end++;
    return { instanceId: c.id, closed: c.status === "concluded", revisions: matching.slice(0, end), events, more: end < matching.length };
  });
}
export type Archive = ReturnType<typeof archive>;
