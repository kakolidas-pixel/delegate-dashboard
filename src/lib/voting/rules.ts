/**
 * The one set of voting rules, shared by procedural motions, amendments and
 * final resolutions. Pure: the server supplies who is in the room and the time.
 */
import { carries, hasQuorum, simpleMajority, specialMajority } from "../majority";
import { isPresent, type Attendance } from "../procedure/types";

export const CATEGORIES = { procedural: "Procedural motion", amendment: "Amendment", resolution: "Draft resolution" } as const;
export type Category = keyof typeof CATEGORIES;

export const METHODS = { physical_aggregate: "Physical, totals only", physical_individual: "Physical, by delegation", digital: "Digital ballot" } as const;
export type Method = keyof typeof METHODS;
/** Consensus is its own way of deciding. It has no ballots and no counts. */
export type RecordedMethod = Method | "consensus";

export const VISIBILITY = {
  secret: "Secret: totals only, for everyone",
  board: "Board: the Board sees each ballot, the room sees totals",
  public: "Public: each ballot is shown with the result",
} as const;
export type Visibility = keyof typeof VISIBILITY;

export const CHOICES = { for: "For", against: "Against", abstain: "Abstain", invalid: "Invalid ballot" } as const;
export type Choice = keyof typeof CHOICES;

export type Elector = { id: number; presentAndVoting: boolean };
/** Captured when voting opens and never recalculated. */
export type Electorate = {
  sessionId: number;
  at: number;
  registered: number;
  quorumNeeded: number;
  eligible: Elector[];
  majority: "simple" | "special";
  needed: number;
};

export type Counts = { for: number; against: number; abstain: number; invalid: number };
/** `missing` is eligible delegations with no ballot at all, which is not an abstention. */
export type VoteTally = Counts & { missing: number };

export class VotingError extends Error {}
const refuse = (message: string): never => {
  throw new VotingError(message);
};

export const majorityOf = (category: Category) => (category === "resolution" ? "special" : "simple");
export const MAJORITY_LABELS = { simple: "Simple majority", special: "Two-thirds majority" } as const;

type Voter = { id: number; voting: boolean; attendance: Attendance };

export function captureElectorate(members: Voter[], category: Category, sessionId: number, now: number): Electorate {
  const voting = members.filter((m) => m.voting);
  const eligible = voting.filter((m) => isPresent(m.attendance)).map((m) => ({ id: m.id, presentAndVoting: m.attendance === "present_voting" }));
  if (!hasQuorum(eligible.length, voting.length))
    refuse(`No quorum. ${eligible.length} voting delegations are present and ${simpleMajority(voting.length)} are needed.`);
  const majority = majorityOf(category);
  return {
    sessionId,
    at: now,
    registered: voting.length,
    quorumNeeded: simpleMajority(voting.length),
    eligible,
    majority,
    needed: majority === "special" ? specialMajority(eligible.length) : simpleMajority(eligible.length),
  };
}

export const abstentionLimit = (category: Category, e: Electorate) => (category === "procedural" ? 0 : e.eligible.filter((v) => !v.presentAndVoting).length);

/** Why this delegation may not cast this ballot, or null. */
export function ballotRefusal(category: Category, e: Electorate, delegationId: number, choice: Choice): string | null {
  const voter = e.eligible.find((v) => v.id === delegationId);
  if (!voter) return "That delegation was not eligible when this vote opened.";
  if (choice !== "abstain") return null;
  if (category === "procedural") return "There are no abstentions on a procedural motion.";
  return voter.presentAndVoting ? "That delegation is present and voting, so it may not abstain." : null;
}

export function tallyOf(counts: Counts, e: Electorate): VoteTally {
  return { ...counts, missing: e.eligible.length - counts.for - counts.against - counts.abstain - counts.invalid };
}

export function countBallots(ballots: { choice: Choice }[], e: Electorate): VoteTally {
  const counts: Counts = { for: 0, against: 0, abstain: 0, invalid: 0 };
  for (const b of ballots) counts[b.choice]++;
  return tallyOf(counts, e);
}

/** A count taken in the room, checked against who could have voted. */
export function checkCounts(category: Category, e: Electorate, counts: Counts): VoteTally {
  if (Object.values(counts).some((n) => !Number.isSafeInteger(n) || n < 0)) refuse("Counts are whole numbers, zero or more.");
  const total = counts.for + counts.against + counts.abstain + counts.invalid;
  if (total > e.eligible.length) refuse(`Only ${e.eligible.length} delegations are eligible. Check the count.`);
  if (category === "procedural" && counts.abstain) refuse("There are no abstentions on a procedural motion.");
  const may = abstentionLimit(category, e);
  if (counts.abstain > may) refuse(`Only ${may} delegations may abstain; the rest are present and voting.`);
  return tallyOf(counts, e);
}

/** Never passes with nobody eligible. The denominator is the electorate, so missing ballots do not shrink it. */
export const passes = (tally: Counts, e: Electorate) => carries(tally.for, e.eligible.length, e.needed);

/** What a count of totals alone cannot establish. */
export function aggregateLimitation(category: Category, e: Electorate): string {
  const bound = e.eligible.filter((v) => v.presentAndVoting).length;
  const base = "Only totals are recorded, so it cannot be checked which delegations voted or that none voted twice.";
  return bound && category !== "procedural"
    ? `${base} ${bound} ${bound === 1 ? "delegation is" : "delegations are"} present and voting; whether any of them abstained cannot be checked.`
    : base;
}
