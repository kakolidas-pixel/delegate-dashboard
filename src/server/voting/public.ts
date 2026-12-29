/**
 * What anyone may be told about votes. A vote in hand is its question and what it
 * needs: never a ballot, never a running total. A result appears only once a
 * Board member has confirmed it, and the Chamber Display shows it only when the
 * Board takes it there.
 */
import { asc, inArray } from "drizzle-orm";
import { CHOICES, MAJORITY_LABELS, type VoteTally } from "../../lib/voting/rules";
import type { Db } from "../db/client";
import { delegation, vote } from "../db/schema";
import { activeVote, ballotsOf, electorateOf } from "./record";

type Reader = Pick<Db, "select">;

export function publicVotes(db: Reader) {
  const names = new Map(db.select().from(delegation).all().map((d) => [d.id, d]));
  const active = activeVote(db);
  const electorate = active && electorateOf(active);
  const openBallots =
    active && active.category === "resolution" && active.visibility === "public"
      ? ballotsOf(db, active.id).reduce<{ for: string[]; against: string[]; abstain: string[] }>(
          (acc, b) => {
            const label = names.get(b.delegationId)?.name;
            if (label && (b.choice === "for" || b.choice === "against" || b.choice === "abstain")) acc[b.choice].push(label);
            return acc;
          },
          { for: [], against: [], abstain: [] },
        )
      : undefined;
  if (openBallots) {
    openBallots.for.sort((a, b) => a.localeCompare(b));
    openBallots.against.sort((a, b) => a.localeCompare(b));
    openBallots.abstain.sort((a, b) => a.localeCompare(b));
  }
  const open = active && {
    voteId: active.id,
    category: active.category,
    question: active.question,
    eligible: electorate!.eligible.length,
    needed: electorate!.needed,
    majority: MAJORITY_LABELS[electorate!.majority],
    /** Taken or already closed in the ballot panel, so a count typed elsewhere would be refused. */
    byBallot: active.method !== "physical_aggregate" || active.status !== "open",
    ballots: openBallots,
  };

  const decided = db
    .select()
    .from(vote)
    .where(inArray(vote.status, ["confirmed"]))
    .orderBy(asc(vote.id))
    .all()
    .filter((v) => v.category === "resolution")
    .map((v) => {
      const e = electorateOf(v);
      const tally = v.tally ? (JSON.parse(v.tally) as VoteTally) : null;
      return {
        voteId: v.id,
        question: v.question,
        outcome: v.method === "consensus" ? "Adopted by consensus" : v.passed ? "The resolution is adopted" : "The resolution is not adopted",
        votesFor: tally?.for ?? null,
        votesAgainst: tally?.against ?? null,
        eligible: e.eligible.length,
        needed: e.needed,
        roll:
          v.visibility === "public"
            ? ballotsOf(db, v.id)
                .map((b) => ({ code: names.get(b.delegationId)!.code, choice: CHOICES[b.choice] }))
                .sort((a, b) => a.code.localeCompare(b.code))
            : [],
      };
    });

  return { open, decided };
}
export type PublicVotes = ReturnType<typeof publicVotes>;
