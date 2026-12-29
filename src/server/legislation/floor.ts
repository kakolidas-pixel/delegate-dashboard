/**
 * The amendment before the committee, and what the rest of the application may
 * know of amendment business. It reads and clears; the Board's commands are in board.ts.
 */
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { OPERATIONS } from "../../lib/amendment";
import { assessIntegrity, integrityLine, type Adopted } from "../../lib/legislation/integrity";
import type { Db } from "../db/client";
import { amendment, amendmentWindow, delegation, resolutionState, systemSettings } from "../db/schema";
import { listOf, verified, viewOf, type Reader, type Verified } from "../portal/amendments";

const KEY = "amendment.floor";
/** `documentId` is the resolution under deliberation; `amendmentId` the proposal presented, if any. */
const Deliberation = z.object({ documentId: z.number(), amendmentId: z.number().nullable(), sessionId: z.number() });
export type Deliberation = z.infer<typeof Deliberation>;

export const VoteSnapshot = z.object({ eligible: z.number(), needed: z.number(), presentAndVoting: z.number(), sessionId: z.number(), at: z.number() });
export type VoteSnapshot = z.infer<typeof VoteSnapshot>;
/** Consensus has no counts: they are null, never zero ballots. */
export const Tally = z.object({ votesFor: z.number().nullable(), votesAgainst: z.number().nullable(), abstentions: z.number().nullable(), eligible: z.number(), needed: z.number(), consensus: z.boolean() });
export type Tally = z.infer<typeof Tally>;

type Writer = Pick<Db, "select" | "insert" | "update">;

export function readDeliberation(db: Reader, sessionId: number | null): Deliberation | null {
  if (!sessionId) return null;
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, KEY)).get();
  if (!row) return null;
  let stored: unknown;
  try {
    stored = JSON.parse(row.value);
  } catch {
    return null;
  }
  const parsed = Deliberation.safeParse(stored);
  return parsed.success && parsed.data.sessionId === sessionId ? parsed.data : null;
}

/** The proposal last put before the committee, whatever the session. Used only to order the AI queue. */
export function presentedAmendment(db: Reader): number | null {
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, KEY)).get();
  try {
    return Deliberation.safeParse(JSON.parse(row?.value ?? "null")).data?.amendmentId ?? null;
  } catch {
    return null;
  }
}

export function writeDeliberation(db: Writer, value: Deliberation | null, now = new Date()) {
  const row = { value: JSON.stringify(value), updatedAt: now };
  db.insert(systemSettings).values({ key: KEY, ...row }).onConflictDoUpdate({ target: systemSettings.key, set: row }).run();
}

/** The one amendment vote that may be open. */
export const openVote = (db: Reader) => db.select().from(amendment).where(and(isNotNull(amendment.vote), isNull(amendment.outcome))).get() ?? null;

/** Adjournment ends the business: an unrecorded vote lapses and nothing stays before the committee. */
export function lapseDeliberation(db: Writer) {
  const voting = openVote(db);
  if (voting) db.update(amendment).set({ vote: null, revision: voting.revision + 1 }).where(eq(amendment.id, voting.id)).run();
  writeDeliberation(db, null);
}

/** Leaving deliberations takes the amendment down; the resolution stays the one in hand. */
export function leaveAmendments(db: Writer) {
  const row = db.select().from(systemSettings).where(eq(systemSettings.key, KEY)).get();
  const parsed = row ? Deliberation.safeParse(JSON.parse(row.value)) : null;
  if (parsed?.success) writeDeliberation(db, { ...parsed.data, amendmentId: null });
}

export function integrityOf(db: Reader, doc: Verified, rows = listOf(db, doc.id)) {
  const adopted: Adopted[] = rows.flatMap((a) => (a.outcome === "adopted" ? [{ affectedClauseId: a.affectedClauseId, classification: a.classification! }] : []));
  return assessIntegrity(doc.baseline, doc.resolution, adopted);
}

/** Why this resolution may not be put to a final vote, or null. */
export function resolutionBlock(db: Reader, doc: Verified): string | null {
  if (doc.state?.scrappedAt) return `${doc.reference} has been scrapped and cannot be put to the vote.`;
  const i = integrityOf(db, doc);
  if (i.state === "reached") return `${doc.reference} cannot go to a final vote. ${integrityLine(i)} Complete the scrapping workflow in the Amendment Ledger.`;
  if (i.state === "policy_needed")
    return `${doc.reference} cannot go to a final vote. Whether it has reached the threshold depends on whether restored clauses count, and the Board has set no rule.`;
  return null;
}

export function finalVoteRefusal(db: Reader, sessionId: number): string | null {
  const floor = readDeliberation(db, sessionId);
  const doc = floor && verified(db, floor.documentId);
  return doc ? resolutionBlock(db, doc) : null;
}

/**
 * What the Chamber Display may be built from: the amendment presented, decisions
 * already recorded, windows and scrapped resolutions. No justification,
 * classification, grouping or analysis is read into it.
 */
export function publicLegislation(db: Reader, sessionId: number | null) {
  const names = new Map(db.select().from(delegation).all().map((d) => [d.id, d]));
  const floor = readDeliberation(db, sessionId);
  const doc = floor && verified(db, floor.documentId);
  let presented = null;
  if (doc && floor?.amendmentId) {
    const rows = listOf(db, doc.id);
    const a = rows.find((r) => r.id === floor.amendmentId);
    if (a && a.status === "admitted" && !a.outcome && a.consolidatedInto === null) {
      const view = viewOf(a, doc, rows);
      const by = names.get(a.delegationId)!;
      const vote = a.vote ? VoteSnapshot.parse(JSON.parse(a.vote)) : null;
      presented = {
        documentId: doc.id,
        reference: doc.reference,
        number: String(a.number),
        by: { code: by.code, name: by.name, fullName: by.fullName, posture: "present" as const },
        action: OPERATIONS[a.operation],
        target: view.summary,
        originalLabel: a.position ? "Placed by" : a.operation === "insert" ? "Following" : "Now reads",
        original: a.originalText,
        proposed: view.proposedText,
        vote: vote && { eligible: vote.eligible, needed: vote.needed },
      };
    }
  }

  const listed = db.select().from(amendment).where(inArray(amendment.outcome, ["adopted", "rejected"])).all();
  const decided = listed.flatMap((a) => {
    const target = a.tally && verified(db, a.documentId);
    if (!target) return [];
    const t = Tally.parse(JSON.parse(a.tally!));
    return [{
      amendmentId: a.id,
      label: `Amendment ${a.number} to ${target.reference}`,
      question: `That amendment ${a.number} to ${target.reference} be adopted`,
      outcome: t.consensus ? "Adopted by consensus" : a.outcome === "adopted" ? "The amendment is adopted" : "The amendment is not adopted",
      votesFor: t.consensus ? null : t.votesFor,
      votesAgainst: t.consensus ? null : t.votesAgainst,
      eligible: t.eligible,
      needed: t.needed,
      at: a.decidedAt!.getTime(),
    }];
  }).sort((a, b) => a.at - b.at);

  const windows = db.select().from(amendmentWindow).all().flatMap((w) => {
    const target = verified(db, w.documentId);
    if (!target) return [];
    const count = listOf(db, w.documentId).length;
    return [{ documentId: w.documentId, reference: target.reference, deadline: (w.closedAt ?? w.deadline).getTime(), closed: !!w.closedAt, count }];
  });

  return { deliberating: floor?.documentId ?? null, presented, decided, windows, scrapped: scrappedResolutions(db) };
}
export type PublicLegislation = ReturnType<typeof publicLegislation>;

const Counts = z.object({ affected: z.number(), operative: z.number(), threshold: z.number() });

function scrappedResolutions(db: Reader) {
  return db
    .select({ id: resolutionState.documentId })
    .from(resolutionState)
    .where(isNotNull(resolutionState.scrappedAt))
    .all()
    .flatMap(({ id }) => {
      const doc = verified(db, id);
      if (!doc?.state?.scrappedCounts) return [];
      return [{ documentId: id, reference: doc.reference, title: doc.resolution.title, ...Counts.parse(JSON.parse(doc.state.scrappedCounts)) }];
    });
}
