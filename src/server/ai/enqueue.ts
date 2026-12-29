/** Putting one question on the queue. The only thing written is the request itself and its audit entry. */
import { and, desc, eq } from "drizzle-orm";
import { AI_FEATURES, PRIORITY, routeOf, type AiFeature } from "../../lib/ai";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { aiJob } from "../db/schema";
import type { Actor } from "../proceedings";
import { readAiSettings } from "./settings";
import { cacheKey, type Inputs } from "./tasks";

export class AiRefusal extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}

/** A resolution, or a crisis file or submission. */
export type Target = { documentId: number } | { crisisRef: string };

export type Options = {
  /** Lower is sooner. A request made by a person is 2 unless said otherwise. */
  priority?: number;
  amendmentId?: number;
  /** What to rebuild the request from, so that a changed source is noticed. */
  ref?: object;
  /** The document and versions asked about, part of the cache key. */
  identity?: unknown;
  /** Queued by the application: never repeats a failed or cancelled request. */
  automatic?: boolean;
};

export function enqueue<K extends AiFeature>(db: Db, actor: Actor, kind: K, target: Target, subject: string, input: Inputs[K], now: Date, options: Options = {}): number {
  return db.transaction(
    (tx) => {
      const settings = readAiSettings(tx);
      const key = cacheKey(kind, input, settings, options.identity ?? null);
      const priority = options.priority ?? PRIORITY.requested;
      const same = tx.select().from(aiJob).where(eq(aiJob.cacheKey, key)).orderBy(desc(aiJob.id)).limit(1).get();
      // Already waiting, running or answered. A stale cancellation is not an answer.
      if (same && (options.automatic ? same.errorCode !== "stale" : same.status !== "failed" && same.status !== "cancelled")) {
        if (same.status === "pending" && priority < same.priority) tx.update(aiJob).set({ priority }).where(eq(aiJob.id, same.id)).run();
        return 0;
      }
      const ref = options.ref ? JSON.stringify(options.ref) : null;
      // An older waiting form of the same question is about text that has since changed.
      if (ref)
        tx.update(aiJob)
          .set({ status: "cancelled", errorCode: "stale", error: "The source changed before this was asked.", finishedAt: now })
          .where(and(eq(aiJob.ref, ref), eq(aiJob.status, "pending")))
          .run();
      const job = tx
        .insert(aiJob)
        .values({ kind, cacheKey: key, ...target, subject, input: JSON.stringify(input), model: routeOf(settings, kind).model, requestedBy: actor.name, createdAt: now, priority, amendmentId: options.amendmentId, ref })
        .returning()
        .get();
      if (!options.automatic) {
        const about = "documentId" in target ? `document:${target.documentId}` : `crisis:${target.crisisRef}`;
        recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "ai.requested", subject: about, detail: { job: job.id, kind, about: subject } });
      }
      return 1;
    },
    { behavior: "immediate" },
  );
}

export function requireFeature(db: Pick<Db, "select">, ...features: AiFeature[]) {
  const settings = readAiSettings(db);
  if (settings.suspended) throw new AiRefusal("AI assistance is suspended. Resume it in Settings.", 409);
  if (!features.some((f) => settings.features[f])) throw new AiRefusal(`Turn on “${features.map((f) => AI_FEATURES[f]).join("” or “")}” in Settings first.`, 409);
  return settings;
}
