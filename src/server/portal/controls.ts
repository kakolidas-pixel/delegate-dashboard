/** The Board's side of the portal: what is open, and who holds a code. */
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { CONTROLS, type Control } from "../../lib/portal";
import { recordAudit } from "../audit";
import { newAccessCode, sha256 } from "../auth/crypto";
import type { Db } from "../db/client";
import { authSession, delegation, systemSettings } from "../db/schema";
import type { Actor } from "../proceedings";

const KEY = "portal.controls";
/** Everything starts closed. */
const Controls = z.object(Object.fromEntries(Object.keys(CONTROLS).map((k) => [k, z.boolean().default(false)])) as Record<Control, z.ZodDefault<z.ZodBoolean>>);
export type Controls = z.output<typeof Controls>;

export class PortalError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}

export function readControls(db: Pick<Db, "select">): Controls & { revision: number } {
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, KEY)).get();
  let stored: unknown = {};
  try {
    if (row) stored = JSON.parse(row.value);
  } catch {
    // An unreadable setting closes everything.
  }
  const parsed = Controls.safeParse(stored);
  return { ...(parsed.success ? parsed.data : Controls.parse({})), revision: row?.revision ?? 0 };
}

const id = z.number().int().positive();
export const PortalCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("control"), control: z.enum(Object.keys(CONTROLS) as [Control, ...Control[]]), open: z.boolean(), expectedRevision: z.number().int().min(0) }),
  /** A new code. Any earlier one, and every session opened with it, stops working. */
  z.object({ type: z.literal("issue"), delegationId: id }),
  /** For every delegation on the roster that holds no working code. */
  z.object({ type: z.literal("issue_missing") }),
  z.object({ type: z.literal("revoke"), delegationId: id }),
]);
export type PortalCommand = z.output<typeof PortalCommand>;

/** Shown to the Board once. Only the hash is kept. */
export type IssuedCode = { code: string; name: string; accessCode: string };

export function executePortal(db: Db, actor: Actor, command: PortalCommand, now = new Date()): IssuedCode[] {
  return db.transaction(
    (tx) => {
      const audit = (action: string, subject?: string, detail?: unknown) =>
        recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action, subject, detail });
      const endSessions = (delegationId: number) =>
        tx.update(authSession).set({ revokedAt: now }).where(and(eq(authSession.kind, "delegate"), eq(authSession.subjectId, delegationId), isNull(authSession.revokedAt))).run();
      const found = (delegationId: number) => {
        const d = tx.select().from(delegation).where(eq(delegation.id, delegationId)).get();
        if (!d || d.removedAt) throw new PortalError("That delegation is not on the roster.", 404);
        return d;
      };
      const issue = (d: typeof delegation.$inferSelect): IssuedCode => {
        const accessCode = newAccessCode();
        tx.update(delegation).set({ accessCodeHash: sha256(accessCode), accessRevokedAt: null, revision: d.revision + 1 }).where(eq(delegation.id, d.id)).run();
        endSessions(d.id);
        audit(d.accessCodeHash ? "portal.access_regenerated" : "portal.access_issued", d.name);
        return { code: d.code, name: d.name, accessCode };
      };

      switch (command.type) {
        case "control": {
          const { revision, ...controls } = readControls(tx);
          // Closing is never refused as stale: it may be urgent.
          if (command.open && command.expectedRevision !== revision) throw new PortalError("The portal settings changed before your action arrived. Nothing was done. Check them and repeat it if still needed.", 409);
          if (controls[command.control] === command.open) return [];
          const row = { value: JSON.stringify({ ...controls, [command.control]: command.open }), revision: revision + 1, updatedAt: now };
          tx.insert(systemSettings).values({ key: KEY, ...row }).onConflictDoUpdate({ target: systemSettings.key, set: row }).run();
          audit(command.open ? "portal.opened" : "portal.closed", CONTROLS[command.control]);
          return [];
        }
        case "issue":
          return [issue(found(command.delegationId))];
        case "issue_missing":
          return tx
            .select()
            .from(delegation)
            .where(isNull(delegation.removedAt))
            .all()
            .filter((d) => !d.accessCodeHash || d.accessRevokedAt)
            .map(issue);
        case "revoke": {
          const d = found(command.delegationId);
          if (!d.accessCodeHash || d.accessRevokedAt) throw new PortalError(`${d.name} holds no working code.`);
          tx.update(delegation).set({ accessRevokedAt: now, revision: d.revision + 1 }).where(eq(delegation.id, d.id)).run();
          endSessions(d.id);
          audit("portal.access_revoked", d.name);
          return [];
        }
      }
    },
    { behavior: "immediate" },
  );
}
