/**
 * The vote record itself: opening, settling and cancelling. What a result does to
 * a motion, amendment or resolution is decided by the caller, inside the same
 * transaction. Nothing here knows about those.
 */
import { and, eq, inArray } from "drizzle-orm";
import { captureElectorate, countBallots, passes, VotingError, type Category, type Electorate, type Method, type RecordedMethod, type Visibility, type VoteTally } from "../../lib/voting/rules";
import { hasQuorum } from "../../lib/majority";
import { tallyMembers, type Member } from "../../lib/procedure/engine";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { vote, voteBallot } from "../db/schema";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Pick<Db, "select">;
export type Actor = { id: number; name: string };
export type VoteRow = typeof vote.$inferSelect;

const refuse = (message: string): never => {
  throw new VotingError(message);
};
const audit = (tx: Tx, actor: Actor, action: string, row: VoteRow, detail?: object) =>
  recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action, subject: `vote:${row.id}`, detail: { category: row.category, subject: row.subjectRef, ...detail } });

/** The one vote that may be in hand: open, or closed and waiting to be confirmed. */
export const activeVote = (db: Reader): VoteRow | null => db.select().from(vote).where(inArray(vote.status, ["open", "closed"])).get() ?? null;
export function activeFor(db: Reader, category: Category, subjectRef: string): VoteRow | null {
  const row = activeVote(db);
  return row && row.category === category && row.subjectRef === subjectRef ? row : null;
}
export const findVote = (db: Reader, id: number) => db.select().from(vote).where(eq(vote.id, id)).get() ?? refuse("That vote is not on record.");
export const electorateOf = (row: Pick<VoteRow, "electorate">) => JSON.parse(row.electorate) as Electorate;
export const ballotsOf = (db: Reader, voteId: number) => db.select().from(voteBallot).where(eq(voteBallot.voteId, voteId)).all();

type Opening = {
  category: Category;
  subjectRef: string;
  question: string;
  members: Member[];
  sessionId: number;
  method?: Method;
  visibility?: Visibility;
};

/** A secret ballot cannot be taken down delegation by delegation by the Board. */
export function checkVisibility(method: RecordedMethod, visibility: Visibility) {
  if (method === "physical_individual" && visibility === "secret") refuse("A ballot recorded by delegation is seen by the Board, so it cannot be secret.");
  if (method === "physical_aggregate" && visibility === "public") refuse("A count of totals has no ballots to show.");
}

export function openVoteRecord(tx: Tx, actor: Actor, o: Opening, now: number): VoteRow {
  if (activeVote(tx)) refuse("Another vote is in hand. Confirm or cancel it first.");
  const method = o.method ?? "physical_aggregate";
  const visibility = o.visibility ?? "board";
  checkVisibility(method, visibility);
  const electorate = captureElectorate(o.members, o.category, o.sessionId, now);
  const row = tx
    .insert(vote)
    .values({
      category: o.category, subjectRef: o.subjectRef, question: o.question, sessionId: o.sessionId, method, visibility,
      electorate: JSON.stringify(electorate), openedBy: actor.name, openedAt: new Date(now),
    })
    .returning()
    .get();
  audit(tx, actor, "vote.opened", row, { method, visibility, eligible: electorate.eligible.length, needed: electorate.needed, electorate });
  return row;
}

/** Whether the committee is quorate now, at the moment the ballot closes. */
export const quorateNow = (members: Member[]) => {
  const t = tallyMembers(members);
  return hasQuorum(t.votingPresent, t.registered);
};

/** Ends balloting and fixes the count. Nothing takes effect until it is confirmed. */
export function closeVoteRecord(tx: Tx, actor: Actor, row: VoteRow, members: Member[], now: number, counted?: VoteTally): VoteRow {
  if (row.status !== "open") refuse("That ballot is already closed.");
  const tally = counted ?? countBallots(ballotsOf(tx, row.id), electorateOf(row));
  const closed = tx
    .update(vote)
    .set({ status: "closed", tally: JSON.stringify(tally), quorateAtClose: quorateNow(members), closedBy: actor.name, closedAt: new Date(now), revision: row.revision + 1 })
    .where(and(eq(vote.id, row.id), eq(vote.status, "open")))
    .returning()
    .get();
  audit(tx, actor, "vote.closed", closed, row.visibility === "secret" ? undefined : { tally });
  return closed;
}

/** The Board member's confirmation. Returns whether it carried. */
export function confirmVoteRecord(tx: Tx, actor: Actor, row: VoteRow, now: number): boolean {
  if (row.status !== "closed") refuse(row.status === "open" ? "Close the ballot first." : "That vote has already been settled.");
  const tally = JSON.parse(row.tally!) as VoteTally;
  const electorate = electorateOf(row);
  const passed = passes(tally, electorate);
  if (passed && !row.quorateAtClose) refuse("Quorum was lost before the ballot closed, so nothing can carry. Cancel the vote and take it again.");
  tx.update(vote).set({ status: "confirmed", passed, confirmedBy: actor.name, confirmedAt: new Date(now), revision: row.revision + 1 }).where(eq(vote.id, row.id)).run();
  audit(tx, actor, "vote.confirmed", row, { passed, eligible: electorate.eligible.length, needed: electorate.needed, ...(row.visibility !== "secret" && { tally }) });
  return passed;
}

/** Adoption by consensus: who could have objected is recorded, and no count. */
export function recordConsensus(tx: Tx, actor: Actor, o: Omit<Opening, "method" | "visibility">, now: number): void {
  if (activeVote(tx)) refuse("A vote is in hand. Confirm or cancel it before adopting by consensus.");
  const electorate = captureElectorate(o.members, o.category, o.sessionId, now);
  const at = new Date(now);
  const row = tx
    .insert(vote)
    .values({
      category: o.category, subjectRef: o.subjectRef, question: o.question, sessionId: o.sessionId, method: "consensus", electorate: JSON.stringify(electorate),
      status: "confirmed", tally: null, passed: true, quorateAtClose: true, openedBy: actor.name, openedAt: at, closedBy: actor.name, closedAt: at, confirmedBy: actor.name, confirmedAt: at,
    })
    .returning()
    .get();
  audit(tx, actor, "vote.consensus", row, { eligible: electorate.eligible.length });
}

export function cancelVoteRecord(tx: Tx, actor: Actor, row: VoteRow) {
  if (row.status !== "open" && row.status !== "closed") refuse("That vote has already been settled.");
  tx.update(vote).set({ status: "cancelled", revision: row.revision + 1 }).where(eq(vote.id, row.id)).run();
  audit(tx, actor, "vote.cancelled", row);
}
