/** What becomes of a resolution. Decided once, with the working text as it stood. */
import { and, eq, isNull } from "drizzle-orm";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { amendmentWindow, resolutionState } from "../db/schema";
import { readDeliberation, writeDeliberation } from "../legislation/floor";
import type { Verified } from "../portal/amendments";
import { setDebateStep, sittingFacts } from "../proceedings";
import type { Actor } from "./record";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Disposition = "adopted" | "rejected" | "withdrawn" | "scrapped";

export function dispose(tx: Tx, doc: Verified, disposition: Disposition, actor: Actor, now: number, detail?: object) {
  const at = new Date(now);
  // Versions are immutable, so naming this one is the snapshot of the final working document.
  const finalVersion = doc.state?.finalVersion ?? doc.version;
  const values = { disposition, disposedAt: at, disposedBy: actor.name, finalVersion, finalisedAt: doc.state?.finalisedAt ?? at };
  // Read again: the row may have moved on earlier in this transaction.
  const revision = tx.select().from(resolutionState).where(eq(resolutionState.documentId, doc.id)).get()?.revision ?? 0;
  tx.insert(resolutionState)
    .values({ documentId: doc.id, ...values })
    .onConflictDoUpdate({ target: resolutionState.documentId, set: { ...values, revision: revision + 1 } })
    .run();
  tx.update(amendmentWindow).set({ closedAt: at }).where(and(eq(amendmentWindow.documentId, doc.id), isNull(amendmentWindow.closedAt))).run();
  const floor = readDeliberation(tx, sittingFacts(tx).sessionId);
  if (floor?.documentId === doc.id) writeDeliberation(tx, null);
  setDebateStep(tx, doc.agendaId, doc.id, "disposition", now);
  recordAudit(tx, {
    actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: `resolution.${disposition}`, subject: `document:${doc.id}`,
    detail: { finalVersion, ...detail },
  });
}
