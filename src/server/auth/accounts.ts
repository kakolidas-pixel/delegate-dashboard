/**
 * Board accounts. Every chair has the same authority, so any of them may manage
 * any account. Nothing is deleted: a chair who leaves is disabled, and their
 * name stays on what they did. Passwords are generated here, shown once and
 * kept only as hashes.
 */
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { recordAudit } from "../audit";
import { revokeRehearsalAccess } from "../crisis/rehearsal";
import type { Db } from "../db/client";
import { authSession, ebUser } from "../db/schema";
import type { Actor } from "../proceedings";
import { hashPassword, newAccessCode, sha256 } from "./crypto";

const userId = z.number().int().positive();
export const AccountCommand = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("add"),
    username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, "A username is 3 to 40 letters, digits, dots, dashes or underscores."),
    displayName: z.string().trim().min(1, "Give the chair a name.").max(80),
  }),
  z.strictObject({ type: z.literal("reset"), userId }),
  z.strictObject({ type: z.literal("disable"), userId }),
  z.strictObject({ type: z.literal("enable"), userId }),
]);
export type AccountCommand = z.output<typeof AccountCommand>;

export class AccountError extends Error {}
const refuse = (message: string): never => {
  throw new AccountError(message);
};

/** Shown once to the chair who asked. */
export type IssuedPassword = { name: string; username: string; password: string };

export const listAccounts = (db: Pick<Db, "select">) =>
  db
    .select({ id: ebUser.id, name: ebUser.displayName, username: ebUser.username, disabled: sql<boolean>`${ebUser.disabledAt} is not null`.mapWith(Boolean) })
    .from(ebUser)
    .orderBy(asc(ebUser.id))
    .all();

/** `keep` is the asking chair's own session, which a reset of their own password leaves signed in. */
export function executeAccount(db: Db, actor: Actor, command: AccountCommand, keep?: string, now = new Date()): IssuedPassword | null {
  // Hashing is deliberately slow, so it is done before the database is held.
  const password = command.type === "add" || command.type === "reset" ? newAccessCode() + "-" + newAccessCode() : null;
  const passwordHash = password ? hashPassword(password) : "";

  return db.transaction(
    (tx) => {
      // Re-read inside the transaction: two chairs disabling each other must not both succeed.
      const self = tx.select().from(ebUser).where(eq(ebUser.id, actor.id)).get();
      if (!self || self.disabledAt) refuse("Your account is no longer active.");
      const audit = (action: string, subject: string) =>
        recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action, subject });
      const signOut = (id: number) => {
        const theirs = and(eq(authSession.kind, "eb"), eq(authSession.subjectId, id), isNull(authSession.revokedAt));
        tx.update(authSession)
          .set({ revokedAt: now })
          .where(keep && id === actor.id ? and(theirs, ne(authSession.tokenHash, sha256(keep))) : theirs)
          .run();
        revokeRehearsalAccess(tx, { issuedBy: id }, now.getTime());
      };

      if (command.type === "add") {
        const { username, displayName } = command;
        const taken = tx.select().from(ebUser).all();
        if (taken.some((u) => u.username.toLowerCase() === username)) refuse("That username is already in use.");
        if (taken.some((u) => u.displayName.toLocaleLowerCase("en") === displayName.toLocaleLowerCase("en"))) refuse("Another account already has that name.");
        tx.insert(ebUser).values({ username, displayName, passwordHash }).run();
        audit("accounts.added", displayName);
        return { name: displayName, username, password: password! };
      }

      const user = tx.select().from(ebUser).where(eq(ebUser.id, command.userId)).get() ?? refuse("That account does not exist.");
      const change = (values: Partial<typeof ebUser.$inferInsert>) => tx.update(ebUser).set(values).where(eq(ebUser.id, user.id)).run();
      switch (command.type) {
        case "reset":
          if (user.disabledAt) refuse("Enable the account before giving it a new password.");
          change({ passwordHash });
          signOut(user.id);
          audit("accounts.password_reset", user.displayName);
          return { name: user.displayName, username: user.username, password: password! };
        case "disable":
          // Since the asking chair stays active, one account always can sign in.
          if (user.id === actor.id) refuse("You cannot disable your own account. Another chair can.");
          if (user.disabledAt) return null;
          change({ disabledAt: now });
          signOut(user.id);
          audit("accounts.disabled", user.displayName);
          return null;
        case "enable":
          if (!user.disabledAt) return null;
          change({ disabledAt: null });
          audit("accounts.enabled", user.displayName);
          return null;
      }
    },
    { behavior: "immediate" },
  );
}
