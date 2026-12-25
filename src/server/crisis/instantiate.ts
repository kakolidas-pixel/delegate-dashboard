/**
 * Turns a snapshot of a scenario into an independent instance: the initial world,
 * the files, and each event that releases held items as a scheduled package.
 * Activation, rehearsal reset and scenario validation all go through here.
 */
import { createHash, randomUUID } from "node:crypto";
import { isTimed } from "../../lib/crisis/publication";
import { byTimeline, Narrative, ScenarioConfig, type TimelineEntry } from "../../lib/crisis/scenario";
import { CHANNELS, type Kind } from "../../lib/crisis/types";
import type { Db } from "../db/client";
import { crisisAttachment, crisisChange, crisisChangeset, crisisChannel, crisisInstance, crisisPackage, crisisSchedule } from "../db/crisis-schema";
import type { Actor } from "../proceedings";
import { installAsset } from "./attachments";
import { applyChangeset, audit, checkContent, createChangeset, putChange, type Reader, type Tx } from "./changes";
import { refuse } from "./errors";
import { assetBytes, assetsOf } from "./scenario-assets";
import { itemsOf, scenarioOf } from "./scenarios";

export type SnapshotItem = { id: string; kind: Kind; delegationId: number | null; data: Record<string, unknown>; disclosure: unknown[] };
export type SnapshotAsset = { id: string; name: string; mime: "application/pdf" | "image/png" | "image/jpeg"; size: number; sha256: string };
export type Snapshot = { scenario: { id: string; title: string; revision: number }; config: ScenarioConfig; narrative: Narrative; items: SnapshotItem[]; assets: SnapshotAsset[] };

export function snapshotOf(db: Reader, scenarioId: string): Snapshot {
  const scenario = scenarioOf(db, scenarioId);
  return {
    scenario: { id: scenario.id, title: scenario.title, revision: scenario.revision },
    config: ScenarioConfig.parse(JSON.parse(scenario.config)),
    narrative: Narrative.parse(JSON.parse(scenario.narrative)),
    items: itemsOf(db, scenarioId).map((i) => ({ id: i.id, kind: i.kind, delegationId: i.delegationId, data: JSON.parse(i.data), disclosure: JSON.parse(i.disclosure) })),
    assets: assetsOf(db, scenarioId).map(({ id, name, mime, size, sha256 }) => ({ id, name, mime, size, sha256 })),
  };
}

export function timelineOf(items: SnapshotItem[]): TimelineEntry[] {
  return items
    .filter((i) => i.kind === "event")
    .map((i): TimelineEntry => {
      const d = i.data as { title: string; enabled: boolean; releaseIds?: string[]; trigger: { type: TimelineEntry["trigger"]; at?: number; condition?: string } };
      return { id: i.id, title: d.title, trigger: d.trigger.type, at: d.trigger.at ?? null, condition: d.trigger.condition ?? "", enabled: d.enabled, releases: d.releaseIds ?? [] };
    })
    .sort(byTimeline);
}

export const heldIds = (items: SnapshotItem[]) => new Set(timelineOf(items).flatMap((e) => e.releases));

export type Start = { mode: "live" | "rehearsal"; simulationStart: number; rate: number; running: boolean; /** A trial for validation: nothing is written to disk. */ trial?: boolean };

/** The caller owns the transaction. Returns the new instance. */
export function instantiate(tx: Tx, actor: Actor, snapshot: Snapshot, start: Start, now: number): number {
  const json = JSON.stringify(snapshot);
  const { id: instanceId } = tx
    .insert(crisisInstance)
    .values({
      scenarioId: snapshot.scenario.id,
      mode: start.mode,
      title: snapshot.scenario.title,
      internet: snapshot.config?.internet ?? "unstated",
      simTime: start.simulationStart,
      simAnchor: now,
      simRate: start.rate,
      simRunning: start.running,
      initialSnapshot: json,
      snapshotHash: createHash("sha256").update(json).digest("hex"),
      activatedBy: actor.id,
      activatedAt: now,
    })
    .returning()
    .get();
  for (const channel of CHANNELS) tx.insert(crisisChannel).values({ instanceId, channel }).run();
  audit(tx, actor, instanceId, "crisis.activated", snapshot.scenario.title, { mode: start.mode, scenarioId: snapshot.scenario.id, scenarioRevision: snapshot.scenario.revision });

  for (const asset of snapshot.assets ?? []) {
    if (!start.trial) installAsset(asset.id, assetBytes(asset) ?? refuse(`The file “${asset.name}” is missing or damaged.`), asset.sha256);
    tx.insert(crisisAttachment).values({ instanceId, ...asset, uploadedBy: actor.name, uploadedAt: now, delegationId: null }).run();
  }

  const held = heldIds(snapshot.items);
  const initial = snapshot.items.filter((i) => !held.has(i.id));
  if (initial.length) {
    const set = tx.insert(crisisChangeset).values({ instanceId, id: randomUUID(), title: "Initial state", basis: "activation", createdBy: actor.name, createdAt: now }).returning().get();
    initial.forEach((item, position) => {
      // Checked again: the roster may have changed since the scenario was written.
      const checked = checkContent(tx, item.kind, item.delegationId, item.data, item.disclosure);
      tx.insert(crisisChange)
        .values({ instanceId, changesetId: set.id, entityId: item.id, position, op: "create", kind: item.kind, delegationId: item.delegationId, data: JSON.stringify(checked.data), disclosure: JSON.stringify(checked.disclosure) })
        .run();
    });
    applyChangeset(tx, actor, set, now);
  }

  // Never pre-approved here: a chair approves automatic publication after reading the package.
  const byId = new Map(snapshot.items.map((i) => [i.id, i]));
  const inner = tx as unknown as Db;
  for (const event of timelineOf(snapshot.items)) {
    if (!event.releases.length) continue;
    const title = event.title;
    const changesetId = createChangeset(inner, actor, instanceId, { title, basis: "preparation", reason: "Held by the scenario for this event." }, now);
    event.releases.forEach((itemId, i) => {
      const item = byId.get(itemId) ?? refuse(`The event “${title}” releases something the scenario does not hold.`);
      putChange(inner, actor, instanceId, changesetId, i + 1, { op: "create", entityId: item.id, kind: item.kind, delegationId: item.delegationId, data: item.data, disclosure: item.disclosure });
    });
    const packageId = randomUUID();
    tx.insert(crisisPackage).values({ instanceId, id: packageId, title, changesetId, createdBy: actor.name, createdAt: now }).run();
    tx.insert(crisisSchedule)
      .values({
        instanceId,
        id: randomUUID(),
        packageId,
        title,
        trigger: event.trigger,
        at: isTimed(event.trigger) ? event.at : null,
        condition: event.condition,
        enabled: event.enabled,
        eventEntityId: event.id,
        createdBy: actor.name,
        createdAt: now,
      })
      .run();
  }
  return instanceId;
}
