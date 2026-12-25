/** Activation, lifecycle, the simulation clock and the submission channels. */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { freezeDeadline, lapsed, pauseSim, startSim, thawDeadline } from "../../lib/crisis/clocks";
import { nextStatus } from "../../lib/crisis/lifecycle";
import { CHANNEL_LABELS, CHANNELS, INTERNET, type Channel } from "../../lib/crisis/types";
import type { Db } from "../db/client";
import { crisisChannel, crisisInstance } from "../db/crisis-schema";
import type { Actor } from "../proceedings";
import { audit, theInstance, type Reader, type Tx } from "./changes";
import { refuse, stale } from "./errors";
import { instantiate, snapshotOf } from "./instantiate";
import { validateScenario } from "./scenario-validate";

export const Activation = z.strictObject({
  scenarioId: z.uuid(),
  mode: z.enum(["live", "rehearsal"]),
  /** The fictional date and time at the start. The clock is left stopped. */
  simulationStart: z.number().int(),
  /** Rehearsals only: an accelerated clock, already running. */
  rate: z.number().min(0.1).max(1000).optional(),
  running: z.boolean().optional(),
});

/** The crisis that delegates and the projector may be shown: the latest live one. Never a rehearsal. */
export const liveInstance = (db: Reader) =>
  db.select().from(crisisInstance).where(eq(crisisInstance.mode, "live")).orderBy(desc(crisisInstance.id)).limit(1).get() ?? null;

/** The instance a delegate session acts in: the latest live crisis, or for test access its one rehearsal. */
export function instanceFor(db: Reader, rehearsal?: number) {
  if (rehearsal === undefined) return liveInstance(db);
  return db.select().from(crisisInstance).where(and(eq(crisisInstance.id, rehearsal), eq(crisisInstance.mode, "rehearsal"))).get() ?? null;
}

/** Copies the scenario into a new, isolated instance and keeps what was copied, unalterably. */
export function activate(db: Db, actor: Actor, input: z.input<typeof Activation>, now = Date.now()): number {
  const { scenarioId, mode, simulationStart, rate, running } = Activation.parse(input);
  if (mode === "live" && (rate !== undefined || running)) refuse("A live crisis starts with its clock stopped, at the scenario's speed.");
  return db.transaction(
    (tx) => {
      const snapshot = snapshotOf(tx, scenarioId);
      if (mode === "live") {
        const current = liveInstance(tx);
        if (current && current.status !== "concluded") refuse("A crisis is already running. Conclude it before activating another.");
        // A rehearsal may be opened on an unfinished scenario; the live crisis may not.
        const [first, ...rest] = validateScenario(tx, scenarioId, now).errors;
        if (first) refuse(`This scenario does not pass validation. ${first.message}${rest.length ? ` (and ${rest.length} more; see the Scenario Builder)` : ""}`);
      }
      return instantiate(tx, actor, snapshot, { mode, simulationStart, rate: rate ?? snapshot.config.clockRate, running: running ?? false }, now);
    },
    { behavior: "immediate" },
  );
}

const minutes = z.number().int().min(1).max(24 * 60);
const expectedRevision = z.number().int().min(0);
const instanceId = z.number().int().positive();
const channel = z.enum(CHANNELS);
export const CrisisCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("activate"), ...Activation.shape }),
  /** Stopping is never refused as stale: it may be urgent. */
  z.strictObject({ type: z.literal("suspend"), instanceId }),
  z.strictObject({ type: z.literal("resume"), instanceId, expectedRevision }),
  z.strictObject({ type: z.literal("conclude"), instanceId, expectedRevision }),
  z.strictObject({ type: z.literal("channel.close"), instanceId, channel }),
  z.strictObject({ type: z.literal("channel.open"), instanceId, expectedRevision, channel, minutes: minutes.optional() }),
  z.strictObject({ type: z.literal("channel.extend"), instanceId, expectedRevision, channel, minutes }),
  z.strictObject({ type: z.literal("internet"), instanceId, expectedRevision, policy: z.enum(INTERNET) }),
  z.strictObject({ type: z.literal("clock.set"), instanceId, expectedRevision, time: z.number().int(), rate: z.number().min(0.1).max(1000) }),
  z.strictObject({ type: z.literal("clock.start"), instanceId, expectedRevision }),
  z.strictObject({ type: z.literal("clock.pause"), instanceId, expectedRevision }),
]);
export type CrisisCommand = z.output<typeof CrisisCommand>;
export type Control = Exclude<CrisisCommand, { type: "activate" }>;

export const channelsOf = (db: Reader, id: number) => db.select().from(crisisChannel).where(eq(crisisChannel.instanceId, id)).all();

const setChannel = (tx: Tx, id: number, name: Channel, values: Partial<typeof crisisChannel.$inferInsert>) =>
  tx.update(crisisChannel).set(values).where(and(eq(crisisChannel.instanceId, id), eq(crisisChannel.channel, name))).run();

export function control(db: Db, actor: Actor, command: Control, now = Date.now()) {
  db.transaction(
    (tx) => {
      const c = theInstance(tx, command.instanceId);
      if (c.status === "concluded") refuse("That crisis has concluded. Its record is closed.");
      if ("expectedRevision" in command && command.expectedRevision !== c.revision) throw stale();
      const rows = channelsOf(tx, c.id);
      const set: Partial<typeof crisisInstance.$inferInsert> = {};
      const sim = { simTime: c.simTime, simAnchor: c.simAnchor, simRate: c.simRate, simRunning: c.simRunning };
      let subject = c.title;
      let detail: object = {};

      switch (command.type) {
        case "suspend":
        case "resume":
        case "conclude": {
          const status = nextStatus(c.status, command.type) ?? refuse(`The crisis is ${c.status}.`);
          set.status = status;
          if (command.type === "resume") {
            if (c.simResume) Object.assign(set, startSim(sim, now));
            set.simResume = false;
            for (const row of rows) setChannel(tx, c.id, row.channel, thawDeadline(row, now));
          } else {
            Object.assign(set, pauseSim(sim, now));
            if (command.type === "suspend") {
              set.simResume = c.simRunning;
              for (const row of rows) setChannel(tx, c.id, row.channel, freezeDeadline(row, now));
            } else {
              set.concludedAt = now;
              for (const row of rows) setChannel(tx, c.id, row.channel, { open: false, deadline: null, remaining: null });
            }
          }
          detail = { from: c.status, to: status };
          break;
        }
        case "channel.close":
          subject = CHANNEL_LABELS[command.channel];
          if (!rows.find((r) => r.channel === command.channel)!.open) return;
          setChannel(tx, c.id, command.channel, { open: false, deadline: null, remaining: null });
          break;
        case "channel.open":
        case "channel.extend": {
          if (c.status !== "active") refuse("Resume the crisis first.");
          const row = rows.find((r) => r.channel === command.channel)!;
          subject = CHANNEL_LABELS[command.channel];
          if (command.type === "channel.extend") {
            if (!row.open || row.deadline === null) refuse("That channel has no deadline to extend.");
            const deadline = Math.max(row.deadline!, now) + command.minutes * 60_000;
            setChannel(tx, c.id, command.channel, { deadline });
            detail = { deadline };
          } else {
            const deadline = command.minutes ? now + command.minutes * 60_000 : null;
            setChannel(tx, c.id, command.channel, { open: true, deadline, remaining: null });
            detail = { deadline };
          }
          break;
        }
        case "internet":
          set.internet = command.policy;
          detail = { policy: command.policy };
          break;
        case "clock.set":
          Object.assign(set, { simTime: command.time, simRate: command.rate, simAnchor: now });
          detail = { time: command.time, rate: command.rate };
          break;
        case "clock.start":
          if (c.status !== "active") refuse("Resume the crisis first.");
          Object.assign(set, startSim(sim, now));
          break;
        case "clock.pause":
          Object.assign(set, pauseSim(sim, now));
          set.simResume = false;
          break;
      }

      tx.update(crisisInstance).set({ ...set, revision: c.revision + 1 }).where(eq(crisisInstance.id, c.id)).run();
      audit(tx, actor, c.id, `crisis.${command.type.replace(".", "_")}`, subject, detail);
    },
    { behavior: "immediate" },
  );
}

/**
 * Why a delegation could not use a channel now, or null. Every submission
 * endpoint must ask this inside its own transaction.
 */
export function channelRefusal(db: Reader, name: Channel, now = Date.now(), rehearsal?: number): string | null {
  const c = instanceFor(db, rehearsal);
  if (!c || c.status === "concluded") return "No crisis is running.";
  const rows = channelsOf(db, c.id);
  if (!rows.find((r) => r.channel === "delegate_access")?.open) return "The Board has closed delegate access to the crisis.";
  if (c.status === "suspended") return "The crisis is suspended.";
  const row = rows.find((r) => r.channel === name);
  if (!row?.open) return `${CHANNEL_LABELS[name]}: closed.`;
  if (lapsed(row, now)) return `${CHANNEL_LABELS[name]}: the deadline has passed.`;
  return null;
}
