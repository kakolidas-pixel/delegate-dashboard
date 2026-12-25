import { asc, desc, eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { agenda, auditEvent, committee, displayDevice, session, systemSettings } from "./db/schema";

/** Board-only. */
export function getCommitteeOverview() {
  const db = getDb();
  const c = db.select().from(committee).get() ?? null;
  const current = db.select().from(session).orderBy(desc(session.number)).get() ?? null;
  const item = current?.agendaId ? (db.select().from(agenda).where(eq(agenda.id, current.agendaId)).get() ?? null) : null;
  return { committee: c, session: current, agenda: item };
}

export const listAuditEvents = (limit = 100) =>
  getDb().select().from(auditEvent).orderBy(desc(auditEvent.id)).limit(limit).all();

export function getSettingsOverview() {
  const db = getDb();
  return {
    settings: db.select().from(systemSettings).orderBy(asc(systemSettings.key)).all(),
    displays: db.select({ id: displayDevice.id, name: displayDevice.name, revokedAt: displayDevice.revokedAt }).from(displayDevice).all(),
  };
}
