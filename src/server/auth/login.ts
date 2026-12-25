import { eq } from "drizzle-orm";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { delegation, displayDevice, ebUser } from "../db/schema";
import { hashPassword, normaliseAccessCode, sha256, verifyPassword } from "./crypto";
import { createSession } from "./sessions";

// Compared against when the username does not exist, so timing does not reveal which names do.
const DECOY = hashPassword("decoy-password-never-valid");

export function loginEB(db: Db, username: string, password: string): string | null {
  const user = db.select().from(ebUser).where(eq(ebUser.username, username)).get();
  const ok = verifyPassword(password, user?.passwordHash ?? DECOY) && !!user && !user.disabledAt;
  if (!ok || !user) {
    recordAudit(db, { actorKind: "anonymous", actorLabel: "Unknown", action: "auth.eb.refused" });
    return null;
  }
  return db.transaction(() => {
    recordAudit(db, { actorKind: "eb", actorId: user.id, actorLabel: user.displayName, action: "auth.eb.signed_in" });
    return createSession(db, "eb", user.id);
  });
}

export function loginDelegate(db: Db, code: string): string | null {
  const found = db
    .select()
    .from(delegation)
    .where(eq(delegation.accessCodeHash, sha256(normaliseAccessCode(code))))
    .get();
  if (!found || found.accessRevokedAt || found.removedAt) {
    recordAudit(db, { actorKind: "anonymous", actorLabel: "Unknown", action: "auth.delegate.refused" });
    return null;
  }
  return db.transaction(() => {
    recordAudit(db, { actorKind: "delegate", actorId: found.id, actorLabel: found.name, action: "auth.delegate.signed_in" });
    return createSession(db, "delegate", found.id);
  });
}

export function pairDisplay(db: Db, key: string): string | null {
  const device = db
    .select()
    .from(displayDevice)
    .where(eq(displayDevice.keyHash, sha256(normaliseAccessCode(key))))
    .get();
  if (!device || device.revokedAt) {
    recordAudit(db, { actorKind: "anonymous", actorLabel: "Unknown", action: "auth.display.refused" });
    return null;
  }
  return db.transaction(() => {
    recordAudit(db, { actorKind: "display", actorId: device.id, actorLabel: device.name, action: "auth.display.paired" });
    return createSession(db, "display", device.id);
  });
}
