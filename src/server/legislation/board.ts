/**
 * The Board's handling of amendments. Every command is one immediate transaction
 * that checks what the member was looking at, applies the rules, records the
 * result and writes the audit entry. A failure leaves nothing changed.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { PROPOSED_LIMIT, RELATIONS, type Relation } from "../../lib/amendment";
import { analyse, changeMarkers, describeMarkers, suggestOrder } from "../../lib/legislation/analysis";
import { detailSignals } from "../../lib/legislation/screen";
import { applyChange, findIn } from "../../lib/legislation/apply";
import { assessIntegrity, integrityLine, type Adopted } from "../../lib/legislation/integrity";
import { captureElectorate, checkCounts, VotingError, type VoteTally } from "../../lib/voting/rules";
import { wholeText, stripClause } from "../../lib/amendment";
import type { Resolution } from "../../lib/resolution/types";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { amendment, amendmentGroup, amendmentWindow, delegation, document, documentVersion, resolutionState } from "../db/schema";
import { sha256Of } from "../documents/storage";
import { changeOf, inOrder, isStale, listOf, verified, viewOf, windowOf, wordingOf, type AmendmentRow, type Reader, type Verified } from "../portal/amendments";
import { PortalError } from "../portal/controls";
import { sittingFacts, type Actor } from "../proceedings";
import { dispose } from "../voting/dispose";
import { activeFor, cancelVoteRecord, closeVoteRecord, confirmVoteRecord, electorateOf, openVoteRecord, recordConsensus } from "../voting/record";
import { integrityOf, openVote, readDeliberation, resolutionBlock, Tally, VoteSnapshot, writeDeliberation } from "./floor";

const id = z.number().int().positive();
const revision = z.number().int().min(1);
const minutes = z.number().int().min(1).max(240);
const count = z.number().int().min(0).max(1000);
const one = { amendmentId: id, expectedRevision: revision };

export const AmendmentCommand = z.discriminatedUnion("type", [
  z.object({ type: z.literal("window.open"), documentId: id, minutes }),
  /** From the deadline, or from now if it has passed. A closed window opens again: there is only ever one. */
  z.object({ type: z.literal("window.extend"), documentId: id, minutes, expectedRevision: revision }),
  z.object({ type: z.literal("window.close"), documentId: id, expectedRevision: revision }),
  z.object({ type: z.literal("admit"), ...one }),
  z.object({ type: z.literal("decline"), ...one }),
  z.object({ type: z.literal("move"), ...one, by: z.union([z.literal(-1), z.literal(1)]) }),
  /** A whole new order. `seen` is the order it replaces, so another member's change is not overwritten. */
  z.object({ type: z.literal("reorder"), documentId: id, order: z.array(id).max(500), seen: z.array(id).max(500) }),
  z.object({ type: z.literal("outcome"), ...one, outcome: z.enum(["rejected", "withdrawn"]) }),
  z.object({ type: z.literal("classify"), ...one, classification: z.enum(["technical", "substantive"]), reason: z.string().trim().max(500).default("") }),
  z.object({ type: z.literal("group"), documentId: id, relation: z.enum(Object.keys(RELATIONS) as [Relation, ...Relation[]]), amendmentIds: z.array(id).min(2).max(30), note: z.string().trim().max(500).default("") }),
  z.object({ type: z.literal("ungroup"), groupId: id }),
  /** Hear several proposals on one clause as one. `wording` is the Board's own; absent, the lead's stands. */
  z.object({ type: z.literal("consolidate"), leadId: id, sources: z.array(z.object(one)).min(1).max(30), expectedRevision: revision, wording: z.string().trim().min(1).max(PROPOSED_LIMIT).optional() }),
  z.object({ type: z.literal("separate"), leadId: id, expectedRevision: revision }),
  z.object({ type: z.literal("present"), ...one }),
  z.object({ type: z.literal("unpresent") }),
  z.object({ type: z.literal("vote.open"), ...one, contextAcknowledged: z.boolean().default(false) }),
  z.object({ type: z.literal("vote.cancel"), ...one }),
  /** Records the decision, and on adoption changes the working text in the same transaction. */
  z.object({ type: z.literal("decide"), ...one, expectedVersion: revision, votes: z.object({ for: count, against: count, abstentions: count }).optional(), consensus: z.boolean().default(false), contextAcknowledged: z.boolean().default(false) }),
  z.object({ type: z.literal("scrap.declare"), documentId: id, expectedRevision: revision }),
  z.object({ type: z.literal("final.publish"), documentId: id, expectedVersion: revision }),
]);
export type AmendmentCommand = z.input<typeof AmendmentCommand>;

const STALE = "The record changed before your action arrived. Nothing was done. Check it and repeat the action if still needed.";
const refuse = (message: string, status?: number): never => {
  throw new PortalError(message, status);
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** True when a ranged proposal still finds its words but the rest of its clause has been rewritten. */
function contextChanged(tx: Reader, a: AmendmentRow, doc: Verified): boolean {
  if (a.rangeStart === null || isStale(a, doc)) return false;
  const base = tx.select().from(documentVersion).where(and(eq(documentVersion.documentId, a.documentId), eq(documentVersion.number, a.baseVersion))).get();
  if (!base) return false;
  return findIn(JSON.parse(base.content) as Resolution, a.targetId)?.clause.text !== findIn(doc.resolution, a.targetId)?.clause.text;
}

/** Sets or lifts the scrapping trigger to match the count. A declaration already made is never undone. */
function syncTrigger(tx: Tx, documentId: number, actor: Actor, now: number) {
  const doc = verified(tx, documentId)!;
  const state = doc.state;
  if (state?.scrappedAt) return;
  const i = integrityOf(tx, doc);
  const triggered = i.state === "reached";
  if (triggered === !!state?.triggeredAt) return;
  const triggeredAt = triggered ? new Date(now) : null;
  tx.insert(resolutionState)
    .values({ documentId, triggeredAt })
    .onConflictDoUpdate({ target: resolutionState.documentId, set: { triggeredAt, revision: (state?.revision ?? 0) + 1 } })
    .run();
  recordAudit(tx, {
    actorKind: "eb", actorId: actor.id, actorLabel: actor.name, subject: `document:${documentId}`,
    action: triggered ? "integrity.threshold_reached" : "integrity.threshold_withdrawn",
    detail: { affected: i.affected, threshold: i.threshold, operative: i.operative },
  });
}

export function executeAmendment(db: Db, actor: Actor, input: AmendmentCommand, now = Date.now()) {
  const command = AmendmentCommand.parse(input);
  try {
    db.transaction((tx) => amendmentIn(tx, actor, command, now), { behavior: "immediate" });
  } catch (error) {
    if (error instanceof VotingError) throw new PortalError(error.message);
    throw error;
  }
}

/** Confirms the ballots on an amendment: the counts come from the closed vote, never from the request. */
export function confirmAmendmentVote(tx: Tx, actor: Actor, voteId: number, amendmentId: number, tally: VoteTally, now: number) {
  const a = tx.select().from(amendment).where(eq(amendment.id, amendmentId)).get()!;
  const command = AmendmentCommand.parse({
    type: "decide", amendmentId, expectedRevision: a.revision, expectedVersion: verified(tx, a.documentId)!.version,
    votes: { for: tally.for, against: tally.against, abstentions: tally.abstain },
  });
  amendmentIn(tx, actor, command, now, voteId);
}

export function cancelAmendmentVote(tx: Tx, actor: Actor, amendmentId: number, now: number) {
  const a = tx.select().from(amendment).where(eq(amendment.id, amendmentId)).get()!;
  amendmentIn(tx, actor, AmendmentCommand.parse({ type: "vote.cancel", amendmentId, expectedRevision: a.revision }), now);
}

function amendmentIn(tx: Tx, actor: Actor, command: z.output<typeof AmendmentCommand>, now: number, confirming?: number) {
      const audit = (action: string, documentId: number, detail?: unknown) =>
        recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action, subject: `document:${documentId}`, detail });
      const document_ = (documentId: number) => verified(tx, documentId) ?? refuse("Only a verified resolution can take amendments.", 404);
      const open = (doc: Verified) => {
        if (doc.state?.disposition && doc.state.disposition !== "scrapped") refuse(`${doc.reference} has been ${doc.state.disposition}. Nothing more is done to it.`);
        if (doc.state?.scrappedAt) refuse(`${doc.reference} has been scrapped. Nothing more is done to it.`);
        if (doc.state?.finalisedAt) refuse(`The final text of ${doc.reference} has been published.`);
        return doc;
      };
      const row = (amendmentId: number, expected: number) => {
        const found = tx.select().from(amendment).where(eq(amendment.id, amendmentId)).get() ?? refuse("That amendment does not exist.", 404);
        if (found.revision !== expected) refuse(STALE, 409);
        return found;
      };
      const set = (target: AmendmentRow, values: Partial<typeof amendment.$inferInsert>) =>
        tx.update(amendment).set({ ...values, revision: target.revision + 1 }).where(eq(amendment.id, target.id)).run();
      const undecided = (a: AmendmentRow) => {
        if (a.outcome) refuse("Its outcome has been published.");
        if (a.consolidatedInto !== null) refuse("It is consolidated into another amendment. Separate it first.");
        return a;
      };
      const notVoting = (a: AmendmentRow) => {
        if (a.vote && !a.outcome) refuse("It is being voted on. Record or cancel the vote first.");
      };
      const sitting = sittingFacts(tx);
      const floor = readDeliberation(tx, sitting.sessionId);
      const takeDown = (amendmentId: number) => {
        if (floor?.amendmentId === amendmentId) writeDeliberation(tx, { ...floor, amendmentId: null });
      };
      /** Deliberation and voting need the committee to be hearing amendments on this agenda. */
      const deliberating = (doc: Verified) => {
        if (!sitting.open) refuse("No session is open.");
        if (sitting.stage !== "amendments") refuse("Move the committee to amendment deliberations first.");
        if (sitting.agendaId !== doc.agendaId) refuse("That resolution belongs to the other agenda.");
        if (doc.status !== "approved") refuse("A correction of the text is open. Verify or discard it first.");
        if (sitting.debate && sitting.debate.documentId !== doc.id) refuse("Another resolution is on the floor.");
        return open(doc);
      };
      const eligibility = (): VoteSnapshot => {
        const e = captureElectorate(sitting.members, "amendment", sitting.sessionId!, now);
        return { eligible: e.eligible.length, needed: e.needed, presentAndVoting: e.eligible.filter((v) => v.presentAndVoting).length, sessionId: e.sessionId, at: now };
      };
      const voteOpening = (a: AmendmentRow, doc: Verified) => ({
        category: "amendment" as const, subjectRef: String(a.id), question: `That amendment ${a.number} to ${doc.reference} be adopted`, members: sitting.members, sessionId: sitting.sessionId!,
      });
      /** Everything that must hold before an amendment can be put to the committee. */
      const decidable = (a: AmendmentRow, acknowledged: boolean) => {
        const doc = deliberating(document_(a.documentId));
        if (a.status !== "admitted") refuse("Admit it first.");
        if (floor?.amendmentId !== a.id) refuse("Present the amendment to the committee first.");
        if (integrityOf(tx, doc).state === "reached") refuse("The integrity threshold has been reached. No further amendment is adopted; complete the scrapping workflow.");
        if (!a.classification) refuse("Classify it as technical or substantive first.");
        if (isStale(a, doc)) refuse("The wording it refers to has changed. It cannot be put to the vote.");
        if (contextChanged(tx, a, doc) && !acknowledged) refuse("The clause has been changed elsewhere since this was written. Read it as it now stands and confirm.");
        const trial = applyChange(doc.resolution, changeOf(a));
        if ("error" in trial) refuse(trial.error);
        return doc;
      };

      switch (command.type) {
        case "window.open":
        case "window.extend":
        case "window.close": {
          const doc = open(document_(command.documentId));
          const w = tx.select().from(amendmentWindow).where(eq(amendmentWindow.documentId, doc.id)).get();
          if (command.type === "window.open") {
            if (w) refuse("This resolution already has its window. Extend it instead.", 409);
            const deadline = new Date(now + command.minutes * 60_000);
            tx.insert(amendmentWindow).values({ documentId: doc.id, openedAt: new Date(now), deadline }).run();
            return audit("amendment.window_opened", doc.id, { deadline: deadline.getTime() });
          }
          if (!w || w.revision !== command.expectedRevision) return refuse(STALE, 409);
          const change = (values: Partial<typeof amendmentWindow.$inferInsert>) =>
            tx.update(amendmentWindow).set({ ...values, revision: w.revision + 1 }).where(eq(amendmentWindow.documentId, doc.id)).run();
          if (command.type === "window.close") {
            if (w.closedAt || now >= w.deadline.getTime()) refuse("The window is already closed.");
            change({ closedAt: new Date(now) });
            return audit("amendment.window_closed", doc.id);
          }
          const deadline = new Date(Math.max(now, w.closedAt ? 0 : w.deadline.getTime()) + command.minutes * 60_000);
          change({ deadline, closedAt: null });
          return audit("amendment.window_extended", doc.id, { from: w.deadline.getTime(), to: deadline.getTime() });
        }

        case "admit": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          if (a.status === "admitted") return;
          const doc = open(document_(a.documentId));
          if (isStale(a, doc)) refuse("The wording it refers to has changed. It cannot be admitted; ask the delegation to submit it again.");
          const last = Math.max(0, ...listOf(tx, a.documentId).map((r) => r.consideration ?? 0));
          set(a, { status: "admitted", consideration: last + 1 });
          return audit("amendment.admit", doc.id, { amendment: a.id, number: a.number });
        }
        case "decline": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          notVoting(a);
          if (listOf(tx, a.documentId).some((r) => r.consolidatedInto === a.id)) refuse("Other amendments are consolidated into it. Separate them first.");
          set(a, { status: "declined", consideration: null });
          takeDown(a.id);
          return audit("amendment.decline", a.documentId, { amendment: a.id, number: a.number });
        }
        case "move": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          const order = inOrder(listOf(tx, a.documentId)).filter((r) => !r.outcome);
          const from = order.findIndex((r) => r.id === a.id);
          const other = (from < 0 ? undefined : order[from + command.by]) ?? refuse("It cannot move further.");
          set(a, { consideration: other.consideration });
          set(other, { consideration: a.consideration });
          return audit("amendment.move", a.documentId, { amendment: a.id, number: a.number, by: command.by });
        }
        case "reorder": {
          const order = inOrder(listOf(tx, command.documentId)).filter((r) => !r.outcome);
          const ids = order.map((r) => r.id);
          if (ids.join() !== command.seen.join()) refuse(STALE, 409);
          if ([...command.order].sort().join() !== [...ids].sort().join()) refuse("The new order must contain every waiting amendment once.");
          const places = order.map((r) => r.consideration!);
          command.order.forEach((amendmentId, i) => {
            const a = order.find((r) => r.id === amendmentId)!;
            if (a.consideration !== places[i]) set(a, { consideration: places[i]! });
          });
          return audit("amendment.reorder", command.documentId, { from: ids, to: command.order });
        }
        case "outcome": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          notVoting(a);
          if (a.status !== "admitted") refuse("Only an admitted amendment has an outcome.");
          open(document_(a.documentId));
          set(a, { outcome: command.outcome, decidedAt: new Date(now), decidedBy: actor.name });
          takeDown(a.id);
          return audit("amendment.outcome", a.documentId, { amendment: a.id, number: a.number, outcome: command.outcome });
        }

        case "classify": {
          const a = row(command.amendmentId, command.expectedRevision);
          if (a.consolidatedInto !== null) refuse("Classify the amendment it is consolidated into.");
          notVoting(a);
          const doc = open(document_(a.documentId));
          if (a.outcome && a.outcome !== "adopted") refuse("It was not adopted, so it changes nothing.");
          // Changing the classification of adopted text is a correction of the record.
          if (a.outcome && command.reason.length < 5) refuse("Say why the classification of an adopted amendment is being corrected.");
          if (command.classification === "technical" && a.operation === "delete" && a.rangeStart === null) refuse("Deleting a whole clause is always substantive.");
          set(a, { classification: command.classification, classifiedBy: actor.name });
          audit("amendment.classify", doc.id, { amendment: a.id, number: a.number, from: a.classification, to: command.classification, ...(command.reason && { reason: command.reason }) });
          if (a.outcome) syncTrigger(tx, doc.id, actor, now);
          return;
        }

        case "group": {
          const members = [...new Set(command.amendmentIds)];
          const rows = listOf(tx, command.documentId);
          if (members.length < 2 || members.some((m) => !rows.some((r) => r.id === m))) refuse("Choose two or more amendments on this resolution.");
          tx.insert(amendmentGroup).values({ documentId: command.documentId, relation: command.relation, members: JSON.stringify(members), note: command.note, createdBy: actor.name, createdAt: new Date(now) }).run();
          return audit("amendment.grouped", command.documentId, { relation: command.relation, amendments: members });
        }
        case "ungroup": {
          const g = tx.select().from(amendmentGroup).where(and(eq(amendmentGroup.id, command.groupId), isNull(amendmentGroup.dissolvedAt))).get() ?? refuse("That grouping is already dissolved.", 409);
          tx.update(amendmentGroup).set({ dissolvedAt: new Date(now), dissolvedBy: actor.name }).where(eq(amendmentGroup.id, g.id)).run();
          return audit("amendment.ungrouped", g.documentId, { group: g.id, relation: g.relation });
        }

        case "consolidate": {
          const lead = undecided(row(command.leadId, command.expectedRevision));
          const doc = open(document_(lead.documentId));
          const sources = command.sources.map((s) => undecided(row(s.amendmentId, s.expectedRevision)));
          const rows = listOf(tx, doc.id);
          if (new Set([lead.id, ...sources.map((s) => s.id)]).size !== sources.length + 1) refuse("Each amendment is chosen once.");
          for (const a of [lead, ...sources]) {
            notVoting(a);
            if (a.documentId !== lead.documentId || a.status !== "admitted") refuse("Only admitted amendments on the same resolution can be consolidated.");
            if (a.targetId !== lead.targetId || a.position !== lead.position) refuse("Consolidate proposals on the same clause and place only. Group the others instead.");
            if (a !== lead && rows.some((r) => r.consolidatedInto === a.id)) refuse(`Separate amendment ${a.number} first; others are consolidated into it.`);
          }
          const wording = command.wording !== undefined && command.wording !== wordingOf(lead) ? command.wording : null;
          if (wording !== null && lead.operation === "delete") refuse("A deletion proposes no wording.");
          // New wording is a new thing to classify.
          if (wording !== null) set(lead, { consolidatedText: wording, classification: null, classifiedBy: null });
          else set(lead, {});
          for (const s of sources) {
            set(s, { consolidatedInto: lead.id });
            takeDown(s.id);
          }
          return audit("amendment.consolidated", doc.id, {
            into: lead.id,
            sources: sources.map((s) => ({ amendment: s.id, number: s.number, wording: s.proposedText })),
            ...(wording !== null && { wording }),
          });
        }
        case "separate": {
          const lead = undecided(row(command.leadId, command.expectedRevision));
          notVoting(lead);
          open(document_(lead.documentId));
          const sources = listOf(tx, lead.documentId).filter((r) => r.consolidatedInto === lead.id);
          if (!sources.length) refuse("Nothing is consolidated into it.");
          for (const s of sources) set(s, { consolidatedInto: null });
          set(lead, lead.consolidatedText === null ? {} : { consolidatedText: null, classification: null, classifiedBy: null });
          return audit("amendment.separated", lead.documentId, { from: lead.id, amendments: sources.map((s) => s.id) });
        }

        case "present": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          const doc = deliberating(document_(a.documentId));
          if (a.status !== "admitted") refuse("Admit it first.");
          if (openVote(tx)) refuse("Another amendment is being voted on.");
          writeDeliberation(tx, { documentId: doc.id, amendmentId: a.id, sessionId: sitting.sessionId! });
          return audit("amendment.presented", doc.id, { amendment: a.id, number: a.number });
        }
        case "unpresent": {
          if (!floor?.amendmentId) return;
          if (openVote(tx)) refuse("Record or cancel the vote first.");
          writeDeliberation(tx, { ...floor, amendmentId: null });
          return audit("amendment.withdrawn_from_floor", floor.documentId, { amendment: floor.amendmentId });
        }

        case "vote.open": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          if (openVote(tx)) refuse("An amendment is already being voted on.");
          if (sitting.motionVoting) refuse("A motion is being voted on.");
          const doc = decidable(a, command.contextAcknowledged);
          const snapshot = eligibility();
          openVoteRecord(tx, actor, voteOpening(a, doc), now);
          set(a, { vote: JSON.stringify(snapshot) });
          return audit("amendment.vote_opened", doc.id, { amendment: a.id, number: a.number, ...snapshot });
        }
        case "vote.cancel": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          if (!a.vote) refuse("No vote is open on it.");
          const row_ = activeFor(tx, "amendment", String(a.id));
          if (row_) cancelVoteRecord(tx, actor, row_);
          set(a, { vote: null });
          return audit("amendment.vote_cancelled", a.documentId, { amendment: a.id, number: a.number });
        }
        case "decide": {
          const a = undecided(row(command.amendmentId, command.expectedRevision));
          // The acknowledgement was given when voting opened.
          const doc = decidable(a, command.contextAcknowledged || !!a.vote);
          if (doc.version !== command.expectedVersion) refuse(STALE, 409);
          let tally: Tally;
          let passed = true;
          if (command.consensus) {
            if (a.vote) refuse("A vote is open. Record it, or cancel it before adopting by consensus.");
            const e = eligibility();
            recordConsensus(tx, actor, voteOpening(a, doc), now);
            tally = { votesFor: null, votesAgainst: null, abstentions: null, eligible: e.eligible, needed: e.needed, consensus: true };
          } else {
            if (!a.vote) refuse("Open the vote first.");
            const snapshot = VoteSnapshot.parse(JSON.parse(a.vote!));
            if (snapshot.sessionId !== sitting.sessionId) refuse("That vote was opened in another session. Cancel it and open it again.");
            let record_ = activeFor(tx, "amendment", String(a.id)) ?? refuse("This vote has no ballot record. Cancel it and open it again.");
            if (confirming !== record_.id) {
              if (record_.method !== "physical_aggregate") refuse("This vote is taken by ballot. Close and confirm it in the ballot panel.");
              if (record_.status !== "open") refuse("The count is already closed. Confirm or cancel it in the ballot panel.");
              const votes = command.votes ?? refuse("Enter the count.");
              const counted = checkCounts("amendment", electorateOf(record_), { for: votes.for, against: votes.against, abstain: votes.abstentions, invalid: 0 });
              record_ = closeVoteRecord(tx, actor, record_, sitting.members, now, counted);
            }
            const counted = JSON.parse(record_.tally!) as VoteTally;
            passed = confirmVoteRecord(tx, actor, record_, now);
            tally = { votesFor: counted.for, votesAgainst: counted.against, abstentions: counted.abstain, eligible: snapshot.eligible, needed: snapshot.needed, consensus: false };
          }
          const record = { tally: JSON.stringify(tally), decidedAt: new Date(now), decidedBy: actor.name };
          takeDown(a.id);
          if (!passed) {
            set(a, { ...record, outcome: "rejected" });
            return audit("amendment.not_adopted", doc.id, { amendment: a.id, number: a.number, ...tally });
          }
          const applied = applyChange(doc.resolution, changeOf(a));
          if ("error" in applied) return refuse(applied.error);
          const previous = tx.select().from(documentVersion).where(and(eq(documentVersion.documentId, doc.id), eq(documentVersion.number, doc.version))).get()!;
          const json = JSON.stringify(applied.resolution);
          const number = doc.version + 1;
          tx.insert(documentVersion)
            .values({
              documentId: doc.id, number, content: json, contentHash: sha256Of(Buffer.from(json)), signatoryCheck: previous.signatoryCheck,
              note: `Amendment ${a.number} adopted`, approvedBy: actor.id, approvedByName: actor.name, approvedAt: new Date(now), kind: "amended", amendmentId: a.id,
            })
            .run();
          set(a, { ...record, outcome: "adopted", adoptedVersion: number, affectedClauseId: applied.affectedClauseId });
          audit("amendment.adopted", doc.id, { amendment: a.id, number: a.number, version: number, classification: a.classification, ...tally });
          syncTrigger(tx, doc.id, actor, now);
          return;
        }

        case "scrap.declare": {
          const doc = open(document_(command.documentId));
          if (!doc.state?.triggeredAt || doc.state.revision !== command.expectedRevision) refuse(STALE, 409);
          const i = integrityOf(tx, doc);
          if (i.state !== "reached") refuse("The threshold has not been reached.");
          if (openVote(tx)) refuse("Record or cancel the open vote first.");
          const counts = { affected: i.affected.length, operative: i.operative, threshold: i.threshold };
          tx.update(resolutionState)
            .set({ scrappedAt: new Date(now), scrappedBy: actor.name, scrappedCounts: JSON.stringify(counts), revision: doc.state!.revision + 1 })
            .where(eq(resolutionState.documentId, doc.id))
            .run();
          tx.update(amendmentWindow).set({ closedAt: new Date(now) }).where(and(eq(amendmentWindow.documentId, doc.id), isNull(amendmentWindow.closedAt))).run();
          if (floor?.documentId === doc.id) writeDeliberation(tx, null);
          dispose(tx, verified(tx, doc.id)!, "scrapped", actor, now, counts);
          return audit("resolution.scrapped", doc.id, counts);
        }
        case "final.publish": {
          const doc = open(document_(command.documentId));
          if (doc.version !== command.expectedVersion) refuse(STALE, 409);
          if (doc.status !== "approved") refuse("A correction of the text is open. Verify or discard it first.");
          const blocked = resolutionBlock(tx, doc);
          if (blocked) refuse(blocked);
          if (windowOf(tx, doc.id, now)?.open) refuse("The submission window is still open.");
          const waiting = listOf(tx, doc.id).filter((a) => !a.outcome && a.consolidatedInto === null && a.status !== "declined");
          if (waiting.length) refuse(`${waiting.length} amendments are still to be disposed of.`);
          tx.insert(resolutionState)
            .values({ documentId: doc.id, finalVersion: doc.version, finalisedAt: new Date(now) })
            .onConflictDoUpdate({ target: resolutionState.documentId, set: { finalVersion: doc.version, finalisedAt: new Date(now), revision: (doc.state?.revision ?? 0) + 1 } })
            .run();
          return audit("resolution.final_published", doc.id, { version: doc.version });
        }
      }
}

// ---- The operations desk ----

function deskResolution(tx: Reader, documentId: number, now: number, names: Map<number, typeof delegation.$inferSelect>, floorId: number | null) {
  const doc = verified(tx, documentId)!;
  const rows = listOf(tx, doc.id);
  const queue = inOrder(rows);
  const waiting = queue.filter((a) => !a.outcome);
  // Findings are about what is still open to the committee, on wording that still stands.
  const open = rows.filter((a) => !a.outcome && a.status !== "declined" && a.consolidatedInto === null && !isStale(a, doc));
  const findings = analyse(doc.resolution, open.map(changeOf));
  const integrity = integrityOf(tx, doc, rows);
  const adopted: Adopted[] = rows.flatMap((a) => (a.outcome === "adopted" ? [{ affectedClauseId: a.affectedClauseId, classification: a.classification! }] : []));
  const numberOf = (amendmentId: number) => rows.find((r) => r.id === amendmentId)!.number;
  const paths = new Map(doc.baseline.operative.map((c, i) => [c.id, c.label || String(i + 1)]));

  const detail = (a: AmendmentRow) => {
    const stale = !a.outcome && isStale(a, doc);
    const found = findIn(doc.resolution, a.targetId);
    const place = waiting.findIndex((w) => w.id === a.id);
    const trial = a.outcome || stale ? null : applyChange(doc.resolution, changeOf(a));
    const after = trial && !("error" in trial)
      ? assessIntegrity(doc.baseline, trial.resolution, [...adopted, { affectedClauseId: trial.affectedClauseId, classification: a.classification ?? "substantive" }])
      : null;
    return {
      ...viewOf(a, doc, rows),
      revision: a.revision,
      status: a.status,
      justification: a.justification,
      submittedAt: a.submittedAt.getTime(),
      submittedPath: a.targetPath,
      submittedWording: a.proposedText,
      proposer: names.get(a.delegationId)!.name,
      observer: !names.get(a.delegationId)!.voting,
      consolidated: a.consolidatedInto !== null,
      sources: rows.filter((r) => r.consolidatedInto === a.id).map((r) => ({ number: r.number, proposer: names.get(r.delegationId)!.name, wording: r.proposedText })),
      targetId: a.targetId,
      position: a.position,
      wholeClause: a.rangeStart === null && !a.position,
      subclauses: a.rangeStart === null && !a.position ? (found?.clause.children.length ?? 0) : 0,
      clauseNow: found ? wholeText(stripClause(found.clause)) : null,
      contextChanged: !a.outcome && contextChanged(tx, a, doc),
      // Immediate, by rule: no model and no queue.
      markers: [describeMarkers(changeMarkers(changeOf(a))), ...detailSignals(a.operation === "insert" ? "" : a.originalText, a.operation === "delete" ? "" : changeOf(a).proposedText)].filter(Boolean).join(". "),
      classification: a.classification,
      classifiedBy: a.classifiedBy,
      vote: a.vote && !a.outcome ? VoteSnapshot.parse(JSON.parse(a.vote)) : null,
      tally: a.tally ? Tally.parse(JSON.parse(a.tally)) : null,
      adoptedVersion: a.adoptedVersion,
      /** Amendments ahead of it in the queue that would leave it nothing to act on. */
      mootIf: a.outcome ? [] : findings.filter((f) => f.moot?.falls === a.id && waiting.findIndex((w) => w.id === f.moot!.by) > -1 && waiting.findIndex((w) => w.id === f.moot!.by) < place).map((f) => numberOf(f.moot!.by)),
      /** The count if it were adopted now, taken as substantive until the Board rules. */
      ifAdopted: after && { affected: after.affected.length, state: after.state },
    };
  };

  return {
    id: doc.id,
    agendaId: doc.agendaId,
    reference: doc.reference,
    title: doc.resolution.title,
    version: doc.version,
    correcting: doc.status !== "approved",
    window: windowOf(tx, doc.id, now),
    presented: queue.some((a) => a.id === floorId && !a.outcome) ? floorId : null,
    amendments: [...queue, ...rows.filter((a) => !queue.includes(a))].map(detail),
    findings: findings.map((f) => ({ ...f, a: numberOf(f.a), b: numberOf(f.b), aId: f.a, bId: f.b, moot: f.moot && { by: numberOf(f.moot.by), falls: numberOf(f.moot.falls) } })),
    suggestedOrder: suggestOrder(doc.resolution, waiting.map(changeOf)),
    groups: tx.select().from(amendmentGroup).where(and(eq(amendmentGroup.documentId, doc.id), isNull(amendmentGroup.dissolvedAt))).orderBy(asc(amendmentGroup.id)).all()
      .map((g) => ({ id: g.id, relation: g.relation, note: g.note, by: g.createdBy, members: (JSON.parse(g.members) as number[]).map(numberOf) })),
    integrity: {
      ...integrity,
      line: integrityLine(integrity),
      affected: integrity.affected.map((c) => ({ id: c, label: paths.get(c)!, restored: integrity.restored.includes(c) })),
      block: resolutionBlock(tx, doc),
    },
    state: {
      revision: doc.state?.revision ?? 0,
      triggered: !!doc.state?.triggeredAt,
      scrapped: !!doc.state?.scrappedAt,
      scrappedBy: doc.state?.scrappedBy ?? null,
      disposition: doc.state?.disposition ?? null,
      finalVersion: doc.state?.finalVersion ?? null,
    },
  };
}

/** Board-only: every verified resolution with its proposals, analysis and integrity count. */
export function boardLedger(db: Db, now = Date.now()) {
  return db.transaction((tx) => {
    const names = new Map(tx.select().from(delegation).all().map((d) => [d.id, d]));
    const documents = tx.select().from(document).where(inArray(document.status, ["approved", "correcting"])).orderBy(asc(document.agendaId), asc(document.number)).all();
    const floor = readDeliberation(tx, sittingFacts(tx).sessionId);
    return {
      now,
      deliberating: floor?.documentId ?? null,
      resolutions: documents.map((row) => deskResolution(tx, row.id, now, names, floor?.documentId === row.id ? floor.amendmentId : null)),
    };
  });
}
export type BoardLedger = ReturnType<typeof boardLedger>;
export type DeskResolution = BoardLedger["resolutions"][number];
export type DeskAmendment = DeskResolution["amendments"][number];
