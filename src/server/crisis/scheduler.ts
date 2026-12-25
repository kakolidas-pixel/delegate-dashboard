/**
 * The clockwork. It holds nothing in memory: every pass reads the schedule from
 * the database, and a publication settles its own row in the same transaction.
 * A restart therefore neither repeats a publication nor forgets one.
 */
import { and, eq, ne } from "drizzle-orm";
import { simulationTime } from "../../lib/crisis/clocks";
import { isTimed, LATE_LIMIT_MS } from "../../lib/crisis/publication";
import type { Db } from "../db/client";
import { crisisInstance, crisisPackage, crisisSchedule } from "../db/crisis-schema";
import { ebUser } from "../db/schema";
import { recordAudit } from "../audit";
import { announceDisplay } from "../realtime/bus";
import { CrisisError } from "./errors";
import { publishWithin, thisSchedule, validatePackage, type Schedule } from "./publication";

type Instance = typeof crisisInstance.$inferSelect;

/** The conference time at which it came due, or null if it has not. */
export function dueSince(s: Pick<Schedule, "trigger" | "at">, c: Pick<Instance, "simTime" | "simAnchor" | "simRate" | "simRunning">, now: number): number | null {
  if (!isTimed(s.trigger) || s.at === null) return null;
  if (s.trigger === "conference_time") return now >= s.at ? s.at : null;
  if (simulationTime(c, now) < s.at) return null;
  // Already past when the clock was last set: it came due then.
  return c.simRunning ? Math.round(c.simAnchor + Math.max(0, s.at - c.simTime) / c.simRate) : c.simAnchor;
}

export type Fired = { scheduleId: string; result: "published" | "review"; reason: string };

function note(db: Pick<Db, "insert">, s: Schedule, action: string, detail: object) {
  recordAudit(db, { actorKind: "system", actorId: null, actorLabel: "Scheduler", action: `crisis.${action}`, subject: s.title, detail: { instanceId: s.instanceId, scheduleId: s.id, ...detail } });
}

/** Re-reads the row inside the write lock: anything done to it meanwhile wins. */
function fire(db: Db, seen: Schedule, now: number): Fired | null {
  return db.transaction(
    (tx): Fired | null => {
      const s = tx.select().from(crisisSchedule).where(thisSchedule(seen)).get();
      if (!s || s.status !== "scheduled" || !s.enabled || s.revision !== seen.revision) return null;
      const c = tx.select().from(crisisInstance).where(eq(crisisInstance.id, s.instanceId)).get()!;
      const since = c.status === "concluded" ? null : dueSince(s, c, now);
      if (since === null) return null;
      const p = tx.select().from(crisisPackage).where(and(eq(crisisPackage.instanceId, s.instanceId), eq(crisisPackage.id, s.packageId))).get()!;
      const approver = s.approvedBy === null ? undefined : tx.select().from(ebUser).where(eq(ebUser.id, s.approvedBy)).get();
      const acknowledged = JSON.parse(s.acknowledged) as string[];

      let held = "";
      if (s.approvedHash === null || !approver) held = "It is due. Automatic publication was not pre-approved.";
      else if (approver.disabledAt) held = "The chair who approved it no longer has an account.";
      else if (c.status === "suspended") held = "It came due while the crisis was suspended.";
      else if (now - since > LATE_LIMIT_MS) held = `It is more than ${LATE_LIMIT_MS / 60_000} minutes overdue.`;
      else {
        const check = validatePackage(tx, p, now);
        if (check.fingerprint !== s.approvedHash) held = "The package was changed after it was approved.";
        else if (check.errors.length) held = check.errors.join(" ");
        else if (check.warnings.some((w) => !acknowledged.includes(w))) held = `Something new needs a look. ${check.warnings.filter((w) => !acknowledged.includes(w)).join(" ")}`;
      }
      if (held) {
        tx.update(crisisSchedule).set({ status: "review", reason: held, revision: s.revision + 1 }).where(thisSchedule(s)).run();
        note(tx, s, "event_held_for_review", { reason: held });
        return { scheduleId: s.id, result: "review", reason: held };
      }
      publishWithin(tx, { id: approver!.id, name: `${approver!.displayName} (scheduled)` }, p, { fingerprint: s.approvedHash!, acknowledged }, now);
      note(tx, s, "event_fired", { approvedBy: approver!.id, packageId: p.id });
      return { scheduleId: s.id, result: "published", reason: "" };
    },
    { behavior: "immediate" },
  );
}

/** One pass. Safe to call as often as wished, and by more than one caller. */
export function runSchedule(db: Db, now = Date.now()): Fired[] {
  const due = db
    .select({ s: crisisSchedule, c: crisisInstance })
    .from(crisisSchedule)
    .innerJoin(crisisInstance, eq(crisisInstance.id, crisisSchedule.instanceId))
    .where(and(eq(crisisSchedule.status, "scheduled"), eq(crisisSchedule.enabled, true), ne(crisisInstance.status, "concluded")))
    .all()
    .flatMap(({ s, c }) => {
      const since = dueSince(s, c, now);
      return since === null ? [] : [{ s, since }];
    })
    // In the order they fell due, then by the time each was set for.
    .sort((a, b) => a.since - b.since || a.s.at! - b.s.at! || a.s.createdAt - b.s.createdAt);

  const done: Fired[] = [];
  for (const { s } of due) {
    try {
      const fired = fire(db, s, now);
      if (fired) done.push(fired);
    } catch (error) {
      // Anything but a refusal is tried again on the next pass: nothing of it was kept.
      if (!(error instanceof CrisisError)) {
        console.error("Scheduled publication failed; it will be tried again.", error);
        continue;
      }
      const reason = error.message;
      db.transaction(
        (tx) => {
          const held = tx.update(crisisSchedule).set({ status: "review", reason, revision: s.revision + 1 }).where(and(thisSchedule(s), eq(crisisSchedule.status, "scheduled"), eq(crisisSchedule.revision, s.revision))).run().changes;
          if (held) {
            note(tx, s, "event_held_for_review", { reason });
            done.push({ scheduleId: s.id, result: "review", reason });
          }
        },
        { behavior: "immediate" },
      );
    }
  }
  if (done.some((f) => f.result === "published")) announceDisplay();
  return done;
}

const TICK_MS = 5000;
const holder = globalThis as unknown as { secretariatScheduler?: { lastTickAt: number | null; failed: boolean } };
const beat = (holder.secretariatScheduler ??= { lastTickAt: null, failed: false });
/** For the health indicator: when the clockwork last ran, and whether that pass failed. */
export const schedulerState = () => ({ ...beat });

/** Runs for as long as the server does, whether or not any screen is open. */
export function startScheduler(db: Db) {
  const tick = () => {
    try {
      runSchedule(db);
      beat.failed = false;
    } catch (error) {
      beat.failed = true;
      console.error("The crisis schedule could not be read.", error);
    }
    beat.lastTickAt = Date.now();
  };
  tick();
  setInterval(tick, TICK_MS).unref();
}
