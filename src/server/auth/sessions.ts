import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { crisisInstance, crisisRehearsalAccess } from "../db/crisis-schema";
import { authSession, delegation, displayDevice, ebUser } from "../db/schema";
import { newToken, sha256 } from "./crypto";

export type Kind = "eb" | "delegate" | "display" | "rehearsal";

export type Principal =
  | { kind: "eb"; id: number; name: string }
  | { kind: "delegate"; id: number; name: string; fullName: string; code: string }
  | { kind: "display"; id: number; name: string }
  /** A chair's test access. `id` is the delegation; `rehearsal` the only instance it reaches. */
  | { kind: "rehearsal"; id: number; name: string; fullName: string; code: string; rehearsal: number };

export const COOKIE_NAMES: Record<Kind, string> = {
  eb: "sec_eb",
  delegate: "sec_delegate",
  display: "sec_display",
  rehearsal: "sec_rehearsal",
};

const HOUR = 60 * 60 * 1000;
export const SESSION_TTL: Record<Kind, number> = { eb: 14 * HOUR, delegate: 14 * HOUR, display: 7 * 24 * HOUR, rehearsal: 14 * HOUR };

export function createSession(db: Db, kind: Kind, subjectId: number, now = new Date()): string {
  const token = newToken();
  db.insert(authSession)
    .values({ tokenHash: sha256(token), kind, subjectId, expiresAt: new Date(now.getTime() + SESSION_TTL[kind]) })
    .run();
  return token;
}

export function revokeSession(db: Db, token: string, now = new Date()) {
  db.update(authSession).set({ revokedAt: now }).where(eq(authSession.tokenHash, sha256(token))).run();
}

/**
 * The single authorisation check. Re-reads the subject each time, so disabling a
 * Board member or revoking a delegation or display takes effect on the next request.
 */
export function resolveSession<K extends Kind>(
  db: Db,
  kind: K,
  token: string | undefined,
  now = new Date(),
): Extract<Principal, { kind: K }> | null {
  if (!token) return null;
  const row = db
    .select()
    .from(authSession)
    .where(and(eq(authSession.tokenHash, sha256(token)), eq(authSession.kind, kind), isNull(authSession.revokedAt)))
    .get();
  if (!row || row.expiresAt <= now) return null;

  const found = ((): Principal | null => {
    if (kind === "eb") {
      const u = db.select().from(ebUser).where(eq(ebUser.id, row.subjectId)).get();
      return u && !u.disabledAt ? { kind: "eb", id: u.id, name: u.displayName } : null;
    }
    if (kind === "delegate") {
      const d = db.select().from(delegation).where(eq(delegation.id, row.subjectId)).get();
      return d && d.accessCodeHash && !d.accessRevokedAt && !d.removedAt
        ? { kind: "delegate", id: d.id, name: d.name, fullName: d.fullName, code: d.code }
        : null;
    }
    if (kind === "rehearsal") {
      const access = db.select().from(crisisRehearsalAccess).where(eq(crisisRehearsalAccess.id, row.subjectId)).get();
      if (!access || access.revokedAt !== null) return null;
      const c = db.select().from(crisisInstance).where(eq(crisisInstance.id, access.instanceId)).get();
      const u = db.select().from(ebUser).where(eq(ebUser.id, access.issuedBy)).get();
      const d = db.select().from(delegation).where(eq(delegation.id, access.delegationId)).get();
      return c?.mode === "rehearsal" && c.status !== "concluded" && u && !u.disabledAt && d && !d.removedAt
        ? { kind: "rehearsal", id: d.id, name: d.name, fullName: d.fullName, code: d.code, rehearsal: c.id }
        : null;
    }
    const s = db.select().from(displayDevice).where(eq(displayDevice.id, row.subjectId)).get();
    return s && !s.revokedAt ? { kind: "display", id: s.id, name: s.name } : null;
  })();

  return found as Extract<Principal, { kind: K }> | null;
}
