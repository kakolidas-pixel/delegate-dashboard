/** One row of system settings. An unreadable row suspends assistance. */
import { eq } from "drizzle-orm";
import { AiSettings, defaultSettings, Endpoint } from "../../lib/ai";
import type { Db } from "../db/client";
import { systemSettings } from "../db/schema";

export const AI_SETTINGS_KEY = "ai.settings";

function initialEndpoint() {
  const fromEnvironment = Endpoint.safeParse(process.env.AI_ENDPOINT);
  return fromEnvironment.success ? fromEnvironment.data : undefined;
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
  const parsed = AiSettings.safeParse(stored);
  return { ...(parsed.success ? parsed.data : { ...fallback, suspended: true }), revision: row.revision };
}

export function writeAiSettings(db: Pick<Db, "insert">, settings: AiSettings, revision: number, now: Date) {
  const row = { value: JSON.stringify(AiSettings.parse(settings)), revision, updatedAt: now };
  db.insert(systemSettings)
    .values({ key: AI_SETTINGS_KEY, ...row })
    .onConflictDoUpdate({ target: systemSettings.key, set: row })
    .run();
}
