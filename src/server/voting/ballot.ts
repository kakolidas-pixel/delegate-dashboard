/**
 * The digital ballot as one delegation sees and casts it. The delegation comes
 * from its session, never from the request.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { abstentionLimit, ballotRefusal, MAJORITY_LABELS } from "../../lib/voting/rules";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { voteBallot } from "../db/schema";
import { PortalError, readControls } from "../portal/controls";
import { sittingFacts } from "../proceedings";
import { activeVote, electorateOf } from "./record";

export const BallotSubmission = z.object({ voteId: z.number().int().positive(), choice: z.enum(["for", "against", "abstain"]) });
export type BallotSubmission = z.infer<typeof BallotSubmission>;

type Reader = Pick<Db, "select">;

function ownBallot(db: Reader, voteId: number, delegationId: number) {
  return db.select().from(voteBallot).where(and(eq(voteBallot.voteId, voteId), eq(voteBallot.delegationId, delegationId))).get() ?? null;
}

export function delegateBallot(db: Reader, delegationId: number) {
  const row = activeVote(db);
  if (!row || row.method !== "digital" || row.status !== "open") return null;
  const electorate = electorateOf(row);
  const voter = electorate.eligible.find((v) => v.id === delegationId);
  if (!voter) return null;
  const mine = ownBallot(db, row.id, delegationId);
  return {
    voteId: row.id,
    category: row.category,
    question: row.question,
    majority: MAJORITY_LABELS[electorate.majority],
    needed: electorate.needed,
    eligible: electorate.eligible.length,
    visibility: row.visibility,
    mayAbstain: abstentionLimit(row.category, electorate) > 0 && !voter.presentAndVoting,
    cast: !!mine,
    choice: row.visibility === "secret" || !mine || mine.choice === "invalid" ? null : mine.choice,
  };
}

/** One ballot per delegation. A repeat of the same ballot is answered as the first was. */
export function castBallot(db: Db, who: { id: number; name: string }, input: BallotSubmission, now = Date.now()) {
  db.transaction(
    (tx) => {
      const controls = readControls(tx);
      if (!controls.portal) throw new PortalError("The Delegate Portal is closed.", 403);
      if (!controls.ballot) throw new PortalError("The Board has not opened ballots.", 403);
      const row = activeVote(tx);
      if (!row || row.id !== input.voteId || row.status !== "open" || row.method !== "digital") throw new PortalError("That ballot is not open.", 409);
      const sitting = sittingFacts(tx);
      if (!sitting.open || sitting.sessionId !== row.sessionId) throw new PortalError("The session is not sitting. The ballot waits.", 409);
      const mine = ownBallot(tx, row.id, who.id);
      if (mine) {
        if (mine.choice === input.choice) return;
        throw new PortalError("Your delegation has already voted. A ballot cannot be changed.", 409);
      }
      const refusal = ballotRefusal(row.category, electorateOf(row), who.id, input.choice);
      if (refusal) throw new PortalError(refusal, 403);
      tx.insert(voteBallot).values({ voteId: row.id, delegationId: who.id, choice: input.choice, source: "digital", castAt: new Date(now) }).run();
      // The choice is never written to the history.
      recordAudit(tx, { actorKind: "delegate", actorId: who.id, actorLabel: who.name, action: "vote.ballot_cast", subject: `vote:${row.id}` });
    },
    { behavior: "immediate" },
  );
}
