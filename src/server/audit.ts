import type { Db } from "./db/client";
import { auditEvent } from "./db/schema";

export type AuditEntry = Omit<typeof auditEvent.$inferInsert, "id" | "at" | "detail"> & { detail?: unknown };

/** Call inside the same transaction as the change it records. Never pass secrets in detail. */
export function recordAudit(db: Pick<Db, "insert">, { detail, ...entry }: AuditEntry) {
  db.insert(auditEvent)
    .values({ ...entry, detail: detail === undefined ? null : JSON.stringify(detail) })
    .run();
}
