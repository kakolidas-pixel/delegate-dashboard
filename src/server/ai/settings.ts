/** One row of system settings. An unreadable row suspends assistance. */
import { eq } from "drizzle-orm";
import { AiSettings, defaultSettings, Endpoint } from "../../lib/ai";
import { isLoopbackHost } from "./ollama";
import type { Db } from "../db/client";
import { systemSettings } from "../db/schema";

export const AI_SETTINGS_KEY = "ai.settings";

function initialEndpoint() {
  const fromEnvironment = Endpoint.safeParse(process.env.AI_ENDPOINT);
  return fromEnvironment.success ? fromEnvironment.data : undefined;
}

/**
 * A row saved by an earlier version lacks the newer fields and names one
 * language model. Its choices are kept and the rest take their defaults.
 */
function upgrade(stored: unknown, fallback: AiSettings): unknown {
  if (!stored || typeof stored !== "object" || !("languageModel" in stored)) return stored;
  const { languageModel, endpoint, ...old } = stored as Record<string, unknown>;
  const address = Endpoint.safeParse(endpoint);
  return {
    ...fallback,
    ...old,
    // The model now runs on this machine; an address elsewhere is not carried over.
    endpoint: address.success && isLoopbackHost(new URL(address.data).hostname) ? address.data : fallback.endpoint,
    complexModel: languageModel,
    features: { ...fallback.features, ...(old.features as object) },
  };
}

export function readAiSettings(db: Pick<Db, "select">): AiSettings & { revision: number } {
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, AI_SETTINGS_KEY)).get();
  const fallback = defaultSettings(initialEndpoint());
  if (!row) return { ...fallback, revision: 0 };
  let stored: unknown;
  try {
    stored = JSON.parse(row.value);
  } catch {
    stored = null;
  }
  const parsed = AiSettings.safeParse(upgrade(stored, fallback));
  return { ...(parsed.success ? parsed.data : { ...fallback, suspended: true }), revision: row.revision };
}

export function writeAiSettings(db: Pick<Db, "insert">, settings: AiSettings, revision: number, now: Date) {
  const row = { value: JSON.stringify(AiSettings.parse(settings)), revision, updatedAt: now };
  db.insert(systemSettings)
    .values({ key: AI_SETTINGS_KEY, ...row })
    .onConflictDoUpdate({ target: systemSettings.key, set: row })
    .run();
}
