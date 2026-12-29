/**
 * Where each waiting request stands and roughly how long it has to go, from how
 * long earlier requests took on this machine. A guide, not a promise: a more
 * urgent request goes in front, and the queue may keep one model going.
 */
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { PRIORITY, type Wait } from "../../lib/ai";
import type { Db } from "../db/client";
import { aiJob } from "../db/schema";
import { presentedAmendment } from "../legislation/floor";
import { readAiSettings } from "./settings";

type Job = typeof aiJob.$inferSelect;
type Reader = Pick<Db, "select">;

/** The amendment before the committee goes first, however its request was made. */
export const rank = (job: Job, presented: number | null) => (job.amendmentId !== null && job.amendmentId === presented ? PRIORITY.live_amendment : job.priority);

const HISTORY = 60;
/** Quicker than this was answered from the store and says nothing about the model. */
const REAL_MS = 1000;
const median = (list: number[]) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]! : null);

export function queueWaits(db: Reader, now = Date.now()): Map<number, Wait> {
  const out = new Map<number, Wait>();
  const live = db.select().from(aiJob).where(inArray(aiJob.status, ["pending", "running"])).orderBy(aiJob.id).all();
  if (!live.length) return out;
  const done = db.select().from(aiJob).where(and(eq(aiJob.status, "completed"), gte(aiJob.latencyMs, REAL_MS))).orderBy(desc(aiJob.id)).limit(HISTORY).all();
  const typical = (job: Job) =>
    median(done.filter((d) => d.kind === job.kind && d.model === job.model).map((d) => d.latencyMs!)) ?? median(done.filter((d) => d.model === job.model).map((d) => d.latencyMs!));
  const presented = presentedAmendment(db);
  const { suspended } = readAiSettings(db);
  const order = [...live].sort((a, b) => Number(b.status === "running") - Number(a.status === "running") || rank(a, presented) - rank(b, presented) || a.id - b.id);
  let ahead = 0;
  // Null once anything in front cannot be estimated.
  let total: number | null = suspended ? null : 0;
  for (const job of order) {
    const running = job.status === "running";
    const own = typical(job);
    const left = own === null ? null : running ? Math.max(0, own - (now - (job.startedAt?.getTime() ?? now))) : own;
    total = total === null || left === null || job.errorCode === "unreachable" ? null : total + left;
    out.set(job.id, { ahead, running, ms: total });
    ahead++;
  }
  return out;
}
