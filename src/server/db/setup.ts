/**
 * The real committee: the two agendas, the chairs and one display. No
 * delegations; the roster is imported in the Delegation Register.
 */
import { recordAudit } from "../audit";
import { AccountCommand } from "../auth/accounts";
import { hashPassword, newAccessCode, newToken, sha256 } from "../auth/crypto";
import type { Db } from "./client";
import { createCommittee } from "./committee";
import { committee, displayDevice, ebUser } from "./schema";

export type Chair = { username: string; displayName: string };

export function setupCommittee(db: Db, wanted: Chair[]) {
  if (db.select().from(committee).get()) throw new Error("This database already holds a committee. Nothing was changed.");
  // The same rules as an account added in Settings.
  const chairs = wanted.map((chair) => {
    const parsed = AccountCommand.safeParse({ type: "add", ...chair });
    if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
    const { username, displayName } = parsed.data as Extract<AccountCommand, { type: "add" }>;
    return { username, displayName, password: newToken().slice(0, 20) };
  });
  if (!chairs.length) throw new Error("Add at least one chair.");
  if (new Set(chairs.map((c) => c.username)).size !== chairs.length) throw new Error("Two chairs have the same username.");
  if (new Set(chairs.map((c) => c.displayName.toLocaleLowerCase("en"))).size !== chairs.length) throw new Error("Two chairs have the same name.");
  const display = { name: "Chamber display", key: newAccessCode() };

  db.transaction((tx) => {
    createCommittee(tx, { demo: false });
    tx.insert(ebUser)
      .values(chairs.map((c) => ({ username: c.username, displayName: c.displayName, passwordHash: hashPassword(c.password) })))
      .run();
    tx.insert(displayDevice).values({ name: display.name, keyHash: sha256(display.key) }).run();
    recordAudit(tx, { actorKind: "system", actorLabel: "Setup script", action: "system.committee_created" });
  });
  return { chairs, display };
}
