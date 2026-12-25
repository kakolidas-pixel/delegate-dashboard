/**
 * The Directorate's frame: stage, channels, clocks, projector, assistance,
 * health and what is waiting on the Board. Read only, except the stage marker
 * and a chair's own preferences.
 */
import { and, count, desc, eq, inArray, isNull, like, ne } from "drizzle-orm";
import { z } from "zod";
import { AI_FEATURE_KEYS } from "../../lib/ai";
import { simulationTime } from "../../lib/crisis/clocks";
import { Preferences, STAGES, type Stage } from "../../lib/crisis/directorate";
import { CHANNEL_LABELS, CHANNELS } from "../../lib/crisis/types";
import { health as aiHealth, probeIfStale } from "../ai/queue";
import { readAiSettings } from "../ai/settings";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { crisisCase, crisisCaseDocument, crisisChangeset, crisisDocument, crisisPackage, crisisSchedule } from "../db/crisis-schema";
import { aiJob, auditEvent, delegation, systemSettings } from "../db/schema";
import { readDisplayState } from "../display";
import type { Actor } from "../proceedings";
import { listDisplays } from "../realtime/bus";
import { theInstance, type Reader } from "./changes";
import { refuse, stale } from "./errors";
import { applicationHealth, backupHealth, databaseHealth } from "./health";
import { channelsOf } from "./instance";
import { deskInstance } from "./publication";

const read = (db: Reader, key: string) => db.select().from(systemSettings).where(eq(systemSettings.key, key)).get();
const parsed = (value: string | undefined): unknown => {
  try {
    return value === undefined ? undefined : JSON.parse(value);
  } catch {
    return undefined;
  }
};
function write(db: Pick<Db, "insert">, key: string, value: object, revision: number, now: number) {
  const row = { value: JSON.stringify(value), revision, updatedAt: new Date(now) };
  db.insert(systemSettings).values({ key, ...row }).onConflictDoUpdate({ target: systemSettings.key, set: row }).run();
}

const stageKey = (instanceId: number) => `crisis.stage.${instanceId}`;
const StoredStage = z.object({ stage: z.enum(Object.keys(STAGES) as [Stage, ...Stage[]]), setBy: z.string(), at: z.number() });

export function stageOf(db: Reader, instanceId: number) {
  const row = read(db, stageKey(instanceId));
  const stored = StoredStage.safeParse(parsed(row?.value));
  return { ...(stored.success ? stored.data : { stage: "unstated" as const, setBy: "", at: 0 }), revision: row?.revision ?? 0 };
}

export function setStage(db: Db, actor: Actor, instanceId: number, stage: Stage, expectedRevision: number, now = Date.now()) {
  db.transaction(
    (tx) => {
      const c = theInstance(tx, instanceId);
      if (c.status === "concluded") refuse("That crisis has concluded. Its record is closed.");
      const current = stageOf(tx, instanceId);
      if (current.revision !== expectedRevision) throw stale();
      write(tx, stageKey(instanceId), { stage, setBy: actor.name, at: now }, current.revision + 1, now);
      recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "crisis.stage_set", subject: STAGES[stage], detail: { instanceId, from: current.stage, to: stage } });
    },
    { behavior: "immediate" },
  );
}

const prefsKey = (memberId: number) => `prefs.directorate.${memberId}`;

export function preferencesOf(db: Reader, memberId: number): Preferences {
  const stored = Preferences.safeParse(parsed(read(db, prefsKey(memberId))?.value));
  return stored.success ? stored.data : Preferences.parse({});
}

/** Each chair's own. No revision check: nobody else writes it. */
export function savePreferences(db: Db, memberId: number, patch: Partial<Preferences>, now = Date.now()) {
  db.transaction(
    (tx) => {
      write(tx, prefsKey(memberId), Preferences.parse({ ...preferencesOf(tx, memberId), ...patch }), 0, now);
    },
    { behavior: "immediate" },
  );
}

/** Which workspace each chair has open. Held in memory and advisory: it locks nothing. */
type Seat = { memberId: number; name: string; workspace: string; at: number };
const holder = globalThis as unknown as { secretariatSeats?: Map<number, Seat> };
const seats = (holder.secretariatSeats ??= new Map());
const FRESH_MS = 15_000;

export function takeSeat(member: Actor, workspace: string, now = Date.now()) {
  seats.set(member.id, { memberId: member.id, name: member.name, workspace, at: now });
}
export function seated(now = Date.now()) {
  for (const [id, seat] of seats) if (now - seat.at > FRESH_MS) seats.delete(id);
  return [...seats.values()].map(({ memberId, name, workspace }) => ({ memberId, name, workspace }));
}

const counted = (rows: { n: number }[]) => rows[0]?.n ?? 0;

/** Work that is waiting for a chair. Counts only; each opens the workspace that holds it. */
function attentionOf(db: Reader, instanceId: number) {
  const filed = db.select({ id: crisisCaseDocument.documentId }).from(crisisCaseDocument).where(eq(crisisCaseDocument.instanceId, instanceId)).all().map((r) => r.id);
  const submitted = db
    .select({ id: crisisDocument.id })
    .from(crisisDocument)
    .where(and(eq(crisisDocument.instanceId, instanceId), eq(crisisDocument.status, "submitted"), ne(crisisDocument.type, "agreement")))
    .all();
  return {
    uncollated: submitted.filter((d) => !filed.includes(d.id)).length,
    undecided: counted(db.select({ n: count() }).from(crisisCase).where(and(eq(crisisCase.instanceId, instanceId), isNull(crisisCase.adjudicationId))).all()),
    drafts: counted(db.select({ n: count() }).from(crisisChangeset).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.status, "draft"))).all()),
    packages: counted(db.select({ n: count() }).from(crisisPackage).where(and(eq(crisisPackage.instanceId, instanceId), eq(crisisPackage.status, "draft"))).all()),
    review: counted(db.select({ n: count() }).from(crisisSchedule).where(and(eq(crisisSchedule.instanceId, instanceId), eq(crisisSchedule.status, "review"))).all()),
    scheduled: db
      .select({ id: crisisSchedule.id, title: crisisSchedule.title, trigger: crisisSchedule.trigger, at: crisisSchedule.at })
      .from(crisisSchedule)
      .where(and(eq(crisisSchedule.instanceId, instanceId), inArray(crisisSchedule.status, ["scheduled", "review"]), eq(crisisSchedule.enabled, true)))
      .all()
      .slice(0, 8),
  };
}

function assistanceOf(db: Db) {
  const settings = readAiSettings(db);
  const tally = new Map(db.select({ status: aiJob.status, n: count() }).from(aiJob).groupBy(aiJob.status).all().map((r) => [r.status, r.n]));
  const state = aiHealth();
  return {
    suspended: settings.suspended,
    enabled: AI_FEATURE_KEYS.some((k) => settings.features[k]),
    state: state.state,
    checkedAt: state.checkedAt,
    lastError: state.lastError,
    pending: tally.get("pending") ?? 0,
    running: tally.get("running") ?? 0,
    failed: tally.get("failed") ?? 0,
  };
}

export function directorateStatus(db: Db, member: Actor, now = Date.now(), backupDir?: string) {
  probeIfStale(db);
  const board = db.transaction((tx) => {
    const c = deskInstance(tx);
    const channels = c ? channelsOf(tx, c.id) : [];
    const display = readDisplayState(tx);
    const screens = listDisplays();
    return {
      instance: c && {
        id: c.id,
        title: c.title,
        rehearsal: c.mode === "rehearsal",
        status: c.status,
        revision: c.revision,
        internet: c.internet,
        simulation: { time: simulationTime(c, now), rate: c.simRate, running: c.simRunning },
        channels: CHANNELS.flatMap((name) => {
          const row = channels.find((r) => r.channel === name);
          return row ? [{ channel: name, label: CHANNEL_LABELS[name], open: row.open, deadline: row.deadline, remaining: row.remaining }] : [];
        }),
      },
      stage: c ? stageOf(tx, c.id) : null,
      projector: { blank: display.blank, revision: display.revision, screens: screens.map((s) => s.name) },
      attention: c ? attentionOf(tx, c.id) : null,
      prefs: preferencesOf(tx, member.id),
      delegations: tx.select({ id: delegation.id, name: delegation.name }).from(delegation).where(isNull(delegation.removedAt)).orderBy(delegation.name).all(),
      recent: tx
        .select({ at: auditEvent.at, actor: auditEvent.actorLabel, action: auditEvent.action, subject: auditEvent.subject })
        .from(auditEvent)
        .where(like(auditEvent.action, "crisis.%"))
        .orderBy(desc(auditEvent.id))
        .limit(8)
        .all()
        .map((e) => ({ ...e, at: e.at.getTime() })),
    };
  });
  return {
    now,
    me: { id: member.id, name: member.name },
    ...board,
    presence: seated(now),
    ai: assistanceOf(db),
    health: { application: applicationHealth(), database: databaseHealth(db, now), backup: backupHealth(backupDir, now) },
  };
}
export type DirectorateStatus = ReturnType<typeof directorateStatus>;
