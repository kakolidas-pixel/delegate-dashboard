/**
 * The Board's handling of votes: opening the final vote on a resolution, taking
 * ballots, closing and confirming. Confirmation is what makes a result take
 * effect, whatever was voted on. Every command is one immediate transaction, so
 * of two members closing or confirming at once, one acts and the other is told.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { integrityLine } from "../../lib/legislation/integrity";
import { ProceduralError } from "../../lib/procedure/engine";
import {
  abstentionLimit, aggregateLimitation, ballotRefusal, checkCounts, CHOICES, MAJORITY_LABELS, METHODS, VISIBILITY, VotingError,
  type Choice, type Method, type Visibility, type VoteTally,
} from "../../lib/voting/rules";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { delegation, document, vote, voteBallot } from "../db/schema";
import { integrityOf, resolutionBlock } from "../legislation/floor";
import { cancelAmendmentVote, confirmAmendmentVote } from "../legislation/board";
import { listOf, verified, windowOf, type Verified } from "../portal/amendments";
import { PortalError } from "../portal/controls";
import { cancelMotionVote, confirmMotionVote, sittingFacts, touchCommittee, type Actor } from "../proceedings";
import { dispose } from "./dispose";
import {
  activeVote, ballotsOf, cancelVoteRecord, checkVisibility, closeVoteRecord, confirmVoteRecord, electorateOf, findVote, openVoteRecord, recordConsensus, type VoteRow,
} from "./record";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const id = z.number().int().positive();
const revision = z.number().int().min(1);
const count = z.number().int().min(0).max(1000);
const method = z.enum(Object.keys(METHODS) as [Method, ...Method[]]);
const visibility = z.enum(Object.keys(VISIBILITY) as [Visibility, ...Visibility[]]);
const one = { voteId: id, expectedRevision: revision };

export const VoteCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("resolution.vote"), documentId: id, method, visibility }),
  z.object({ type: z.literal("resolution.consensus"), documentId: id }),
  z.object({ type: z.literal("resolution.withdraw"), documentId: id, reason: z.string().trim().min(5, "Say why the resolution is withdrawn.").max(500) }),
  /** How a vote in hand is taken, fixed once the first ballot is in. */
  z.object({ type: z.literal("vote.configure"), ...one, method, visibility }),
  /** One delegation's ballot taken in the room. Null removes a mistake while the ballot is open. */
  z.object({ type: z.literal("vote.record"), voteId: id, delegationId: id, choice: z.enum(Object.keys(CHOICES) as [Choice, ...Choice[]]).nullable() }),
  /** A count of totals. Closes the ballot; confirming is separate. */
  z.object({ type: z.literal("vote.count"), ...one, for: count, against: count, abstentions: count, invalid: count.default(0) }),
  z.object({ type: z.literal("vote.close"), ...one }),
  z.object({ type: z.literal("vote.confirm"), ...one }),
  z.object({ type: z.literal("vote.cancel"), ...one }),
]);
export type VoteCommand = z.input<typeof VoteCommand>;

const STALE = "The vote changed before your action arrived. Nothing was done. Check it and repeat the action if still needed.";
const refuse = (message: string, status?: number): never => {
  throw new PortalError(message, status);
};
const resolutionQuestion = (reference: string) => `That draft resolution ${reference} be adopted`;

/** Everything that must hold before a resolution is put to the committee. */
function decidable(tx: Tx, documentId: number, now: number): { doc: Verified; sessionId: number; members: ReturnType<typeof sittingFacts>["members"] } {
  const sitting = sittingFacts(tx);
  const doc = verified(tx, documentId) ?? refuse("Only a verified resolution can be voted on.", 404);
  if (!sitting.open) refuse("No session is open.");
  const blocked = resolutionBlock(tx, doc);
  if (blocked) refuse(blocked);
  if (doc.state?.disposition) refuse(`${doc.reference} has been ${doc.state.disposition}.`);
  if (sitting.stage !== "voting" || sitting.debate?.documentId !== doc.id) refuse(`Bring ${doc.reference} to final voting in formal debate first.`);
  if (doc.status !== "approved") refuse("A correction of the text is open. Verify or discard it first.");
  if (windowOf(tx, doc.id, now)?.open) refuse("The amendment submission window is still open.");
  const waiting = listOf(tx, doc.id).filter((a) => !a.outcome && a.consolidatedInto === null && a.status !== "declined");
  if (waiting.length) refuse(`${waiting.length === 1 ? "1 amendment is" : `${waiting.length} amendments are`} still to be disposed of.`);
  return { doc, sessionId: sitting.sessionId!, members: sitting.members };
}

export function executeVote(db: Db, actor: Actor, input: VoteCommand, now = Date.now()) {
  const command = VoteCommand.parse(input);
  try {
    db.transaction((tx) => run(tx, actor, command, now), { behavior: "immediate" });
  } catch (error) {
    if (error instanceof VotingError || error instanceof ProceduralError) throw new PortalError(error.message);
    throw error;
  }
}

function run(tx: Tx, actor: Actor, command: z.output<typeof VoteCommand>, now: number) {
  /** The vote named, still in hand, in the sitting it was opened in. */
  const inHand = (voteId: number, expected?: number): VoteRow => {
    const row = findVote(tx, voteId);
    if (row.status === "confirmed" || row.status === "cancelled") refuse(`That vote has already been ${row.status}.`, 409);
    if (expected !== undefined && row.revision !== expected) refuse(STALE, 409);
    const sitting = sittingFacts(tx);
    if (!sitting.open || sitting.sessionId !== row.sessionId) refuse("The session in which that vote was opened is not sitting.");
    return row;
  };

  switch (command.type) {
    case "resolution.vote": {
      const { doc, sessionId, members } = decidable(tx, command.documentId, now);
      openVoteRecord(tx, actor, { category: "resolution", subjectRef: String(doc.id), question: resolutionQuestion(doc.reference), members, sessionId, method: command.method, visibility: command.visibility }, now);
      return touchCommittee(tx);
    }
    case "resolution.consensus": {
      const { doc, sessionId, members } = decidable(tx, command.documentId, now);
      recordConsensus(tx, actor, { category: "resolution", subjectRef: String(doc.id), question: resolutionQuestion(doc.reference), members, sessionId }, now);
      dispose(tx, doc, "adopted", actor, now, { consensus: true });
      return touchCommittee(tx);
    }
    case "resolution.withdraw": {
      const doc = verified(tx, command.documentId) ?? refuse("That resolution is not on record.", 404);
      if (doc.state?.disposition || doc.state?.scrappedAt) refuse(`${doc.reference} has already been disposed of.`);
      if (activeVote(tx)) refuse("A vote is in hand. Confirm or cancel it first.");
      dispose(tx, doc, "withdrawn", actor, now, { reason: command.reason });
      return touchCommittee(tx);
    }
    case "vote.configure": {
      const row = inHand(command.voteId, command.expectedRevision);
      if (row.status !== "open") refuse("The ballot is closed.");
      if (ballotsOf(tx, row.id).length) refuse("Ballots are already in. Cancel the vote and open it again to take it differently.");
      checkVisibility(command.method, command.visibility);
      tx.update(vote).set({ method: command.method, visibility: command.visibility, revision: row.revision + 1 }).where(eq(vote.id, row.id)).run();
      recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "vote.configured", subject: `vote:${row.id}`, detail: { method: command.method, visibility: command.visibility } });
      return;
    }
    case "vote.record": {
      const row = inHand(command.voteId);
      if (row.status !== "open") refuse("The ballot is closed.", 409);
      if (row.method !== "physical_individual") refuse("This vote is not being recorded by delegation.");
      const key = and(eq(voteBallot.voteId, row.id), eq(voteBallot.delegationId, command.delegationId));
      const was = tx.select().from(voteBallot).where(key).get();
      if (command.choice === null) {
        if (!was) return;
        tx.delete(voteBallot).where(key).run();
      } else {
        const refusal = ballotRefusal(row.category, electorateOf(row), command.delegationId, command.choice);
        if (refusal) refuse(refusal);
        const values = { choice: command.choice, source: "recorded" as const, castAt: new Date(now) };
        tx.insert(voteBallot).values({ voteId: row.id, delegationId: command.delegationId, ...values }).onConflictDoUpdate({ target: [voteBallot.voteId, voteBallot.delegationId], set: values }).run();
      }
      recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action: "vote.ballot_recorded", subject: `vote:${row.id}`, detail: { delegationId: command.delegationId, from: was?.choice ?? null, to: command.choice } });
      return;
    }
    case "vote.count": {
      const row = inHand(command.voteId, command.expectedRevision);
      if (row.method !== "physical_aggregate") refuse("This vote is not being counted as totals.");
      const counted = checkCounts(row.category, electorateOf(row), { for: command.for, against: command.against, abstain: command.abstentions, invalid: command.invalid });
      closeVoteRecord(tx, actor, row, sittingFacts(tx).members, now, counted);
      return touchCommittee(tx);
    }
    case "vote.close": {
      const row = inHand(command.voteId, command.expectedRevision);
      if (row.method === "physical_aggregate") refuse("Enter the count to close this ballot.");
      closeVoteRecord(tx, actor, row, sittingFacts(tx).members, now);
      return touchCommittee(tx);
    }
    case "vote.confirm": {
      const row = inHand(command.voteId, command.expectedRevision);
      if (row.status !== "closed") refuse("Close the ballot first.");
      const tally = JSON.parse(row.tally!) as VoteTally;
      switch (row.category) {
        case "procedural":
          return confirmMotionVote(tx, actor, row.id, row.subjectRef.split(":")[1]!, tally, now);
        case "amendment":
          confirmAmendmentVote(tx, actor, row.id, Number(row.subjectRef), tally, now);
          return touchCommittee(tx);
        case "resolution": {
          const { doc } = decidable(tx, Number(row.subjectRef), now);
          const passed = confirmVoteRecord(tx, actor, row, now);
          dispose(tx, doc, passed ? "adopted" : "rejected", actor, now, { voteId: row.id });
          return touchCommittee(tx);
        }
      }
      return;
    }
    case "vote.cancel": {
      const row = inHand(command.voteId, command.expectedRevision);
      if (row.category === "resolution") {
        cancelVoteRecord(tx, actor, row);
        return touchCommittee(tx);
      }
      // A motion or amendment also has to be put back where it was.
      if (row.category === "procedural") return cancelMotionVote(tx, actor, row.subjectRef.split(":")[1]!, now);
      cancelAmendmentVote(tx, actor, Number(row.subjectRef), now);
      return touchCommittee(tx);
    }
  }
}

// ---- What the Board sees ----

export function voteBoard(db: Db, now = Date.now()) {
  return db.transaction((tx) => {
    const names = new Map(tx.select().from(delegation).all().map((d) => [d.id, d]));
    const sitting = sittingFacts(tx);
    const here = new Map(sitting.members.map((m) => [m.id, m.attendance]));
    const row = activeVote(tx);

    let active = null;
    if (row) {
      const electorate = electorateOf(row);
      const ballots = ballotsOf(tx, row.id);
      // Digital choices are not read while the ballot is open, and secret ones not at all.
      const seen = row.visibility !== "secret" && (row.method === "physical_individual" || row.status === "closed");
      active = {
        id: row.id,
        revision: row.revision,
        category: row.category,
        question: row.question,
        method: row.method as Method,
        visibility: row.visibility,
        status: row.status as "open" | "closed",
        eligible: electorate.eligible.length,
        needed: electorate.needed,
        majority: MAJORITY_LABELS[electorate.majority],
        mayAbstain: abstentionLimit(row.category, electorate),
        received: ballots.length,
        electorate: electorate.eligible.map((v) => {
          const b = ballots.find((x) => x.delegationId === v.id);
          const attendance = here.get(v.id);
          return {
            id: v.id,
            name: names.get(v.id)!.name,
            presentAndVoting: v.presentAndVoting,
            /** Still counted: the electorate was fixed when the vote opened. */
            left: attendance !== "present" && attendance !== "present_voting",
            voted: !!b,
            choice: seen ? (b?.choice ?? null) : null,
          };
        }),
        tally: row.tally ? (JSON.parse(row.tally) as VoteTally) : null,
        quorate: row.quorateAtClose,
        limitation: row.method === "physical_aggregate" ? aggregateLimitation(row.category, electorate) : null,
      };
    }

    const documents = tx.select().from(document).where(inArray(document.status, ["approved", "correcting"])).all();
    const resolutions = documents.map((d) => {
      const doc = verified(tx, d.id)!;
      const rows = listOf(tx, doc.id);
      const party = (list: { delegationId: number | null; text: string }[]) => list.map((p) => (p.delegationId && names.get(p.delegationId)?.name) || p.text);
      return {
        id: doc.id,
        agendaId: doc.agendaId,
        reference: doc.reference,
        title: doc.resolution.title,
        version: doc.version,
        disposition: doc.state?.disposition ?? (doc.state?.scrappedAt ? ("scrapped" as const) : null),
        main: party(doc.resolution.mainSubmitters),
        co: party(doc.resolution.coSubmitters),
        integrity: integrityLine(integrityOf(tx, doc, rows)),
        blocked: resolutionBlock(tx, doc),
        waiting: rows.filter((a) => !a.outcome && a.consolidatedInto === null && a.status !== "declined").length,
        window: windowOf(tx, doc.id, now),
      };
    });

    const record = tx.select().from(vote).where(inArray(vote.status, ["confirmed", "cancelled"])).orderBy(desc(vote.id)).limit(100).all().map((v) => {
      const e = electorateOf(v);
      return {
        id: v.id,
        category: v.category,
        question: v.question,
        method: v.method,
        visibility: v.visibility,
        status: v.status,
        passed: v.passed,
        eligible: e.eligible.length,
        needed: e.needed,
        majority: MAJORITY_LABELS[e.majority],
        tally: v.tally ? (JSON.parse(v.tally) as VoteTally) : null,
        ballots:
          v.visibility === "secret" || v.method === "consensus" || v.method === "physical_aggregate"
            ? []
            : ballotsOf(tx, v.id).map((b) => ({ name: names.get(b.delegationId)!.name, choice: CHOICES[b.choice] })),
        confirmedBy: v.confirmedBy,
        at: (v.confirmedAt ?? v.openedAt).getTime(),
      };
    });

    return { now, active, resolutions, record };
  });
}
export type VoteBoard = ReturnType<typeof voteBoard>;
export type ActiveVote = NonNullable<VoteBoard["active"]>;
