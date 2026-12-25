import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export function openDatabase(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(resolve(path)), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = FULL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  return drizzle(sqlite, { schema });
}

export type Db = ReturnType<typeof openDatabase>;

export function migrateDatabase(db: Db) {
  // Rebuilding a referenced table needs the checks off, and SQLite ignores the
  // switch inside the migrator's transaction, so it is set here and verified after.
  db.$client.pragma("foreign_keys = OFF");
  try {
    migrate(db, { migrationsFolder: resolve(process.cwd(), "drizzle") });
    const broken = db.$client.pragma("foreign_key_check") as unknown[];
    if (broken.length) throw new Error(`The database has ${broken.length} broken references after migration. Restore it from backup.`);
  } finally {
    db.$client.pragma("foreign_keys = ON");
  }
}

const holder = globalThis as unknown as { secretariatDb?: Db };

/** One connection per process, shared by the custom server and Next. */
export function getDb(): Db {
  return (holder.secretariatDb ??= openDatabase(process.env.DATABASE_PATH ?? "./data/secretariat.db"));
}
