/** Measured state of the parts the Directorate depends on. Nothing here is assumed. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { BACKUP_STALE_MS } from "../../lib/crisis/directorate";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import type { Actor } from "../proceedings";
import { refuse } from "./errors";
import { schedulerState } from "./scheduler";

export const backupDirectory = () => process.env.BACKUP_DIR ?? join(dirname(resolve(process.env.DATABASE_PATH ?? "./data/secretariat.db")), "backups");

const readJson = <T>(path: string): T | null => {
  try {
    return JSON.parse(readFileSync(resolve(process.cwd(), path), "utf8")) as T;
  } catch {
    return null;
  }
};

/** A full check reads the whole file, so its answer is kept for a few minutes. */
const CHECK_MS = 5 * 60_000;
const checked = new WeakMap<Db, { at: number; ok: boolean }>();

export function databaseHealth(db: Db, now = Date.now()) {
  try {
    db.get(sql`select 1`);
    let last = checked.get(db);
    if (!last || now - last.at > CHECK_MS) {
      last = { at: now, ok: db.$client.pragma("quick_check", { simple: true }) === "ok" };
      checked.set(db, last);
    }
    const applied = (db.get(sql`select count(*) as n from __drizzle_migrations`) as { n: number }).n;
    const expected = readJson<{ entries: unknown[] }>("drizzle/meta/_journal.json")?.entries.length ?? null;
    const path = db.$client.name;
    const bytes = path !== ":memory:" && existsSync(path) ? statSync(path).size : null;
    return { ok: last.ok && (expected === null || applied >= expected), integrity: last.ok, checkedAt: last.at, applied, expected, bytes };
  } catch {
    return { ok: false, integrity: false, checkedAt: now, applied: null, expected: null, bytes: null };
  }
}

export function backupHealth(directory = backupDirectory(), now = Date.now()) {
  let latest: { name: string; at: number; bytes: number } | null = null;
  try {
    for (const name of readdirSync(directory)) {
      if (!name.endsWith(".db")) continue;
      const file = statSync(join(directory, name));
      if (!latest || file.mtimeMs > latest.at) latest = { name, at: Math.round(file.mtimeMs), bytes: file.size };
    }
  } catch {
    // No directory yet: there is no backup.
  }
  const state: "none" | "stale" | "current" = !latest ? "none" : now - latest.at > BACKUP_STALE_MS ? "stale" : "current";
  return { state, latest };
}

const running = new Set<string>();

/** An online copy of the database, checked before it is given its name. Stored files are not in it. */
export async function runBackup(db: Db, actor: Actor, directory = backupDirectory(), now = Date.now()) {
  if (running.has(directory)) refuse("A backup is already being written. Wait for it to finish.");
  running.add(directory);
  const name = `secretariat-${new Date(now).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}-${String(now % 1000).padStart(3, "0")}.db`;
  const part = join(directory, `${name}.part`);
  try {
    mkdirSync(directory, { recursive: true });
    await db.$client.backup(part);
    const copy = new Database(part);
    const result = copy.pragma("quick_check", { simple: true });
    // A single file, with nothing left beside it to be lost when it is moved.
    copy.pragma("journal_mode = DELETE");
    copy.close();
    if (result !== "ok") refuse("The copy did not pass its check and was discarded. The live database is unchanged.");
    renameSync(part, join(directory, name));
    recordAudit(db, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "system.backup", subject: name });
    return name;
  } finally {
    rmSync(part, { force: true });
    running.delete(directory);
  }
}

export function applicationHealth() {
  return {
    version: readJson<{ version: string }>("package.json")?.version ?? "unknown",
    node: process.versions.node,
    uptimeSeconds: Math.round(process.uptime()),
    scheduler: schedulerState(),
  };
}
