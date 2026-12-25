/**
 * Rehearsals: instances of their own which no delegate or projector is shown.
 * A chair may sign this device in to one as a delegation. Nothing here can
 * touch a live crisis.
 */
import { and, desc, eq, isNull, type SQL } from "drizzle-orm";
import { simulationTime } from "../../lib/crisis/clocks";
import { recordAudit } from "../audit";
import { createSession } from "../auth/sessions";
import type { Db } from "../db/client";
import { crisisInstance, crisisRehearsalAccess, crisisSchedule } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import type { Actor } from "../proceedings";
import { audit, theInstance, type Tx } from "./changes";
import { refuse } from "./errors";
import { instantiate, snapshotOf, type Snapshot } from "./instantiate";
import { activate, channelsOf, control } from "./instance";

export function revokeRehearsalAccess(db: Pick<Db, "update">, by: { instanceId?: number; issuedBy?: number }, now = Date.now()) {
  const where: SQL[] = [isNull(crisisRehearsalAccess.revokedAt)];
  if (by.instanceId !== undefined) where.push(eq(crisisRehearsalAccess.instanceId, by.instanceId));
  if (by.issuedBy !== undefined) where.push(eq(crisisRehearsalAccess.issuedBy, by.issuedBy));
  db.update(crisisRehearsalAccess).set({ revokedAt: now }).where(and(...where)).run();
}

export const openRehearsal = (db: Db, actor: Actor, scenarioId: string, simulationStart: number, rate: number, now = Date.now()) =>
  activate(db, actor, { scenarioId, mode: "rehearsal", simulationStart, rate, running: rate !== 1 }, now);

function rehearsal(db: Pick<Db, "select">, instanceId: number) {
  const c = theInstance(db, instanceId);
  if (c.mode !== "rehearsal") refuse("That is the live crisis. Only a rehearsal is reset, closed or entered for testing.");
  return c;
}

export function closeRehearsal(db: Db, actor: Actor, instanceId: number, now = Date.now()) {
  const c = rehearsal(db, instanceId);
  if (c.status !== "concluded") control(db, actor, { type: "conclude", instanceId, expectedRevision: c.revision }, now);
  revokeRehearsalAccess(db, { instanceId }, now);
}

/**
 * The old rehearsal is concluded and kept; a new one opens. From the snapshot it
 * is the same scenario as before, however the master has been edited since.
 */
export function resetRehearsal(db: Db, actor: Actor, instanceId: number, from: "snapshot" | "scenario", now = Date.now()): number {
  return db.transaction(
    (tx) => {
      const c = rehearsal(tx, instanceId);
      const original = JSON.parse(c.initialSnapshot) as Snapshot;
      const snapshot = from === "snapshot" ? original : snapshotOf(tx, c.scenarioId);
      closeRehearsal(tx as unknown as Db, actor, instanceId, now);
      const start = snapshot.config?.simulationStart ?? c.simTime;
      const next = instantiate(tx as Tx, actor, snapshot, { mode: "rehearsal", simulationStart: start, rate: c.simRate, running: c.simRate !== 1 }, now);
      audit(tx, actor, next, "crisis.rehearsal_reset", c.title, { from: instanceId, using: from });
      return next;
    },
    { behavior: "immediate" },
  );
}

/** A session which reaches this rehearsal as this delegation, and nothing else. */
export function testAccess(db: Db, actor: Actor, instanceId: number, delegationId: number, now = Date.now()): string {
  return db.transaction(
    (tx) => {
      const c = rehearsal(tx, instanceId);
      if (c.status === "concluded") refuse("That rehearsal has been closed.");
      const d = tx.select().from(delegation).where(eq(delegation.id, delegationId)).get();
      if (!d || d.removedAt) refuse("That delegation is not on the roster.");
      const { id } = tx.insert(crisisRehearsalAccess).values({ instanceId, delegationId, issuedBy: actor.id, issuedAt: now }).returning().get();
      recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "crisis.test_access", subject: d!.name, detail: { instanceId } });
      return createSession(tx as unknown as Db, "rehearsal", id, new Date(now));
    },
    { behavior: "immediate" },
  );
}

/** Unfinished rehearsals, with what is needed to run one from the Scenario Builder. */
export function rehearsals(db: Pick<Db, "select">, now = Date.now()) {
  return db
    .select()
    .from(crisisInstance)
    .where(eq(crisisInstance.mode, "rehearsal"))
    .orderBy(desc(crisisInstance.id))
    .all()
    .filter((c) => c.status !== "concluded")
    .map((c) => ({
      id: c.id,
      scenarioId: c.scenarioId,
      title: c.title,
      status: c.status,
      revision: c.revision,
      snapshotHash: c.snapshotHash,
      openedAt: c.activatedAt,
      simulation: { time: simulationTime(c, now), rate: c.simRate, running: c.simRunning },
      channelsOpen: channelsOf(db, c.id).filter((r) => r.open).length,
      schedules: db
        .select({ id: crisisSchedule.id, title: crisisSchedule.title, trigger: crisisSchedule.trigger, at: crisisSchedule.at, status: crisisSchedule.status, reason: crisisSchedule.reason })
        .from(crisisSchedule)
        .where(eq(crisisSchedule.instanceId, c.id))
        .all()
        .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.title.localeCompare(b.title)),
    }));
}
export type Rehearsal = ReturnType<typeof rehearsals>[number];
