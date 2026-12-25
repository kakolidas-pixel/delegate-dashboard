/** Putting one question on the queue. The only thing written is the request itself and its audit entry. */
import { desc, eq } from "drizzle-orm";
import { AI_FEATURES, type AiFeature } from "../../lib/ai";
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

export function enqueue<K extends AiFeature>(db: Db, actor: Actor, kind: K, target: Target, subject: string, input: Inputs[K], now: Date): number {
  return db.transaction(
    (tx) => {
      const settings = readAiSettings(tx);
      const key = cacheKey(kind, input, settings);
      const same = tx.select().from(aiJob).where(eq(aiJob.cacheKey, key)).orderBy(desc(aiJob.id)).limit(1).get();
      // Already waiting, running or answered.
      if (same && same.status !== "failed" && same.status !== "cancelled") return 0;
      const job = tx
        .insert(aiJob)
        .values({ kind, cacheKey: key, ...target, subject, input: JSON.stringify(input), model: kind === "retrieval" ? settings.embeddingModel : settings.languageModel, requestedBy: actor.name, createdAt: now })
        .returning()
        .get();
      const about = "documentId" in target ? `document:${target.documentId}` : `crisis:${target.crisisRef}`;
      recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "ai.requested", subject: about, detail: { job: job.id, kind, about: subject } });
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
