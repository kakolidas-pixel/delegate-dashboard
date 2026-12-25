/**
 * What each audience is given. Filtering happens here, on the server, field by
 * field. A viewer with no rule for an object is sent nothing that shows it exists.
 */
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { simulationTime } from "../../lib/crisis/clocks";
import { figures, isNationKind, type NationKind } from "../../lib/crisis/indicators";
import { CHANNEL_LABELS, CHANNELS, isNational, PRIVATE_FIELDS, type Disclosure } from "../../lib/crisis/types";
import { CabinetView, ProjectorView, type Item } from "../../lib/crisis/views";
import { ruleFor, withoutHiddenReferences, type Viewer } from "../../lib/crisis/visibility";
import type { Db } from "../db/client";
import { crisisAttachment, crisisChange, crisisChangeset, crisisEntity, crisisInstance, crisisScenario } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import { readDisplayState } from "../display";
import { revisionsOf, theInstance, type Reader } from "./changes";
import { channelsOf, instanceFor, liveInstance } from "./instance";

const liveEntities = (db: Reader, instanceId: number) =>
  db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), isNull(crisisEntity.retiredAt))).orderBy(asc(crisisEntity.id)).all();

export function worldFor(db: Reader, instanceId: number, viewer: Viewer, now = Date.now()): Item[] {
  const permitted = liveEntities(db, instanceId).flatMap((entity) => {
    const owner = isNational(entity.kind, JSON.parse(entity.data)) ? entity.delegationId : null;
    const rule = ruleFor(JSON.parse(entity.disclosure) as Disclosure[], viewer, now, owner);
    return rule ? [{ entity, rule, own: viewer.kind === "delegation" && viewer.id === owner }] : [];
  });
  const visible = new Set(permitted.map((p) => p.entity.id));
  const fileNames = new Map(attachmentsOf(db, instanceId).map((f) => [f.id, f.name]));
  return permitted.map(({ entity, rule, own }): Item => {
    const base = { id: entity.id, kind: entity.kind, level: rule.level };
    if (rule.level !== "full") return { ...base, title: rule.shown!.title, text: rule.shown!.text, geometry: rule.shown!.geometry, report: rule.shown!.report };
    const data = withoutHiddenReferences(entity.kind, JSON.parse(entity.data) as object, visible);
    for (const field of PRIVATE_FIELDS) delete data[field];
    // The list of who may use a service is the Board's. A delegation is told only about itself.
    if (entity.kind === "space_asset") {
      if (viewer.kind === "delegation") data.access = (data.accessIds as number[] | undefined)?.includes(viewer.id) ?? false;
      delete data.accessIds;
    }
    const attached = (data.attachmentIds as string[] | undefined) ?? [];
    delete data.attachmentIds;
    const files = viewer.kind === "delegation" ? attached.flatMap((id) => (fileNames.has(id) ? [{ id, name: fileNames.get(id)! }] : [])) : [];
    const history = own && viewer.kind === "delegation" && isNationKind(entity.kind) ? ownHistory(db, instanceId, entity.id, entity.kind, viewer.id) : [];
    return { ...base, title: rule.shown?.title ?? String(data.title ?? data.name), data, ...(files.length && { files }), ...(own && { own }), ...(history.length && { history }) };
  });
}

/** Past figures of a delegation's own record, leaving out any state that was withheld from it then. */
function ownHistory(db: Reader, instanceId: number, entityId: string, kind: NationKind, delegationId: number) {
  return revisionsOf(db, instanceId, entityId)
    .filter((r) => !r.retired && r.delegationId === delegationId && !(JSON.parse(r.disclosure) as Disclosure[]).some((d) => d.level === "withheld"))
    .slice(0, 20)
    .map((r) => ({ at: r.at, worldRevision: r.worldRevision, data: figures(kind, JSON.parse(r.data) as Record<string, unknown>) }));
}

export const attachmentsOf = (db: Reader, instanceId: number) =>
  db.select({ id: crisisAttachment.id, name: crisisAttachment.name }).from(crisisAttachment).where(eq(crisisAttachment.instanceId, instanceId)).all();

/** Everything in the world, for the Board's own map. Never sent to any other audience. */
export function boardWorld(db: Reader, instanceId: number): Item[] {
  return liveEntities(db, instanceId).map((entity) => {
    const data = JSON.parse(entity.data) as Record<string, unknown>;
    const names = new Map(attachmentsOf(db, instanceId).map((f) => [f.id, f.name]));
    const files = ((data.attachmentIds as string[] | undefined) ?? []).flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : []));
    return { id: entity.id, kind: entity.kind, level: "full", title: String(data.title ?? data.name), data, ...(files.length && { files }) };
  });
}

type Instance = typeof crisisInstance.$inferSelect;
const clockOf = (c: Instance, now: number) => ({ time: simulationTime(c, now), rate: c.simRate, running: c.simRunning });
const channelList = (db: Reader, c: Instance, now: number) => {
  const rows = channelsOf(db, c.id);
  return CHANNELS.map((channel) => {
    const row = rows.find((r) => r.channel === channel)!;
    const passed = row.deadline !== null && row.deadline <= now;
    return { channel, label: CHANNEL_LABELS[channel], open: c.status === "active" && row.open && !passed, deadline: row.deadline };
  });
};

export function projectorView(db: Db, now = Date.now()): ProjectorView {
  return db.transaction((tx) => {
    const empty = { now, title: "", simulation: null, open: [], items: [] };
    // The wall's emergency blank covers the Situation Room too.
    if (readDisplayState(tx).blank) return ProjectorView.parse({ ...empty, blank: true, status: "none" });
    const c = liveInstance(tx);
    if (!c || c.status === "concluded") return ProjectorView.parse({ ...empty, blank: false, status: c?.status ?? "none" });
    return ProjectorView.parse({
      now,
      blank: false,
      status: c.status,
      title: c.title,
      simulation: clockOf(c, now),
      open: channelList(tx, c, now).filter((x) => x.open && x.channel !== "delegate_access"),
      items: worldFor(tx, c.id, { kind: "public" }, now),
    });
  });
}

/** The delegation comes from the session, never from the request. */
export function cabinetView(db: Db, delegationId: number, now = Date.now(), rehearsal?: number): CabinetView {
  return db.transaction((tx) => {
    const c = instanceFor(tx, rehearsal);
    const access = c && c.status !== "concluded" && channelsOf(tx, c.id).find((r) => r.channel === "delegate_access")?.open;
    if (!c || !access)
      return CabinetView.parse({ now, available: false, status: c?.status === "concluded" ? "concluded" : "none", title: "", simulation: null, internet: "unstated", channels: [], items: [] });
    return CabinetView.parse({
      now,
      available: true,
      status: c.status,
      title: c.title,
      simulation: clockOf(c, now),
      internet: c.internet,
      channels: channelList(tx, c, now).filter((x) => x.channel !== "delegate_access"),
      items: worldFor(tx, c.id, { kind: "delegation", id: delegationId }, now),
    });
  });
}

/** The Board's page. `perspective` previews the world as one audience would receive it. */
export function boardView(db: Db, perspective: Viewer | null = null, now = Date.now()) {
  return db.transaction((tx) => {
    const instances = tx.select().from(crisisInstance).orderBy(desc(crisisInstance.id)).all();
    const unfinished = instances.filter((i) => i.status !== "concluded");
    // A running live crisis is never hidden behind a rehearsal.
    const current = unfinished.find((i) => i.mode === "live") ?? unfinished[0] ?? instances[0] ?? null;
    const c = current && theInstance(tx, current.id);
    return {
      now,
      scenarios: tx.select({ id: crisisScenario.id, title: crisisScenario.title, description: crisisScenario.description }).from(crisisScenario).orderBy(asc(crisisScenario.createdAt)).all(),
      delegations: tx.select({ id: delegation.id, name: delegation.name }).from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.name)).all(),
      instance: c && {
        id: c.id,
        mode: c.mode,
        title: c.title,
        status: c.status,
        revision: c.revision,
        worldRevision: c.worldRevision,
        internet: c.internet,
        simulation: clockOf(c, now),
        channels: channelsOf(tx, c.id)
          .map((r) => ({ channel: r.channel, label: CHANNEL_LABELS[r.channel], open: r.open, deadline: r.deadline, remaining: r.remaining }))
          .sort((a, b) => CHANNELS.indexOf(a.channel) - CHANNELS.indexOf(b.channel)),
        entities: liveEntities(tx, c.id).length,
        drafts: tx
          .select({ id: crisisChangeset.id, title: crisisChangeset.title })
          .from(crisisChangeset)
          .where(and(eq(crisisChangeset.instanceId, c.id), eq(crisisChangeset.status, "draft")))
          .all()
          .map((d) => ({ ...d, changes: tx.select().from(crisisChange).where(and(eq(crisisChange.instanceId, c.id), eq(crisisChange.changesetId, d.id))).all().length })),
        perspective: perspective ? worldFor(tx, c.id, perspective, now) : null,
      },
    };
  });
}
export type BoardView = ReturnType<typeof boardView>;
