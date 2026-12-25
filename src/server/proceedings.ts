/**
 * The authoritative committee record. Every write is one immediate transaction:
 * check the revision the Board member was looking at, apply the rules, store the
 * result, write the audit entry, move the revision on.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { parseRoster } from "@/lib/csv";
import type { Command } from "@/lib/procedure/commands";
import { adjournProceedings, apply, openProceedings, pauseAll, ProceduralError, tallyMembers, type Member } from "@/lib/procedure/engine";
import { movesFrom } from "@/lib/procedure/machine";
import { DURATION_DEFAULTS, emptyProceedings, MOTION_LABELS, type DebateStep, type Durations, type Proceedings } from "@/lib/procedure/types";
import { checkCounts, VotingError, type VoteTally } from "@/lib/voting/rules";
import { recordAudit } from "./audit";
import type { Db } from "./db/client";
import { approvedDocuments } from "./documents/service";
import { finalVoteRefusal, lapseDeliberation, leaveAmendments, openVote, publicLegislation, readDeliberation, resolutionBlock } from "./legislation/floor";
import { verified } from "./portal/amendments";
import { publicVotes } from "./voting/public";
import { activeFor, activeVote, cancelVoteRecord, closeVoteRecord, confirmVoteRecord, electorateOf, openVoteRecord, recordConsensus } from "./voting/record";
import { agenda, agendaProceedings, attendance, committee, delegation, session, systemSettings } from "./db/schema";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Reader = Pick<Db, "select">;

export type Actor = { id: number; name: string };

export class ConflictError extends Error {
  constructor(readonly revision: number) {
    super("The record changed before your action arrived. Nothing was done. Check the screen and repeat it if still needed.");
  }
}
const refuse = (message: string): never => {
  throw new ProceduralError(message);
};

const theCommittee = (db: Reader) => db.select().from(committee).get() ?? refuse("No committee has been set up.");

function currentSession(db: Reader, c: typeof committee.$inferSelect) {
  return c.currentSessionId
    ? db.select().from(session).where(eq(session.id, c.currentSessionId)).get()
    : db.select().from(session).orderBy(desc(session.number)).get();
}

function readDurations(db: Reader): Durations {
  const rows = db.select().from(systemSettings).where(inArray(systemSettings.key, ["speaking.opening_seconds", "speaking.durations"])).all();
  const value = (key: string) => {
    const row = rows.find((r) => r.key === key);
    return row ? (JSON.parse(row.value) as unknown) : undefined;
  };
  const opening = value("speaking.opening_seconds");
  return {
    ...DURATION_DEFAULTS,
    ...(typeof opening === "number" && { opening }),
    ...(value("speaking.durations") as Partial<Durations> | undefined),
  };
}

function readProceedings(db: Reader, agendaId: number): Proceedings {
  const row = db.select().from(agendaProceedings).where(eq(agendaProceedings.agendaId, agendaId)).get();
  return row ? { ...emptyProceedings(), ...(JSON.parse(row.state) as Proceedings) } : emptyProceedings();
}

function writeProceedings(tx: Tx, agendaId: number, state: Proceedings, now: number) {
  const row = { state: JSON.stringify(state), updatedAt: new Date(now) };
  tx.insert(agendaProceedings).values({ agendaId, ...row }).onConflictDoUpdate({ target: agendaProceedings.agendaId, set: row }).run();
}

const roster = (db: Reader, committeeId: number) =>
  db
    .select({
      id: delegation.id,
      code: delegation.code,
      name: delegation.name,
      fullName: delegation.fullName,
      voting: delegation.voting,
      position: delegation.position,
      removedAt: delegation.removedAt,
      accessCodeHash: delegation.accessCodeHash,
      accessRevokedAt: delegation.accessRevokedAt,
    })
    .from(delegation)
    .where(eq(delegation.committeeId, committeeId))
    .orderBy(asc(delegation.position), asc(delegation.name))
    .all();

function marks(db: Reader, sessionId: number | undefined) {
  if (!sessionId) return new Map<number, typeof attendance.$inferSelect>();
  return new Map(db.select().from(attendance).where(eq(attendance.sessionId, sessionId)).all().map((a) => [a.delegationId, a]));
}

/** Which agenda is sitting and whether the room is lobbying. */
export function currentSitting(db: Reader) {
  const c = theCommittee(db);
  const sitting = currentSession(db, c);
  const byId = new Map(db.select().from(agenda).where(eq(agenda.committeeId, c.id)).all().map((a) => [a.id, a.code]));
  const state = sitting?.status === "open" && sitting.agendaId ? readProceedings(db, sitting.agendaId) : null;
  return {
    agendaId: sitting?.agendaId ?? null,
    // A consultation called during lobbying sets it aside; it does not end it.
    lobbying: state?.stage === "lobbying" || state?.interrupted?.stage === "lobbying",
    codes: { committee: c.abbreviation, byId },
  };
}

/** The sitting as the amendment engine needs it: whether it is open, at what stage, and who is in the room. */
export function sittingFacts(db: Reader) {
  const c = theCommittee(db);
  const sitting = currentSession(db, c) ?? null;
  const marked = marks(db, sitting?.id);
  const members: Member[] = roster(db, c.id)
    .filter((d) => !d.removedAt)
    .map((d) => ({ id: d.id, name: d.name, voting: d.voting, attendance: marked.get(d.id)?.status ?? "pending" }));
  const proceedings = sitting?.agendaId ? readProceedings(db, sitting.agendaId) : null;
  return {
    sessionId: sitting?.id ?? null,
    open: sitting?.status === "open",
    agendaId: sitting?.agendaId ?? null,
    stage: sitting?.status === "open" ? (proceedings?.stage ?? null) : null,
    motionVoting: !!proceedings?.motions.some((m) => m.status === "voting"),
    debate: proceedings?.debate ?? null,
    members,
  };
}

/** Everything the Board's screens show. Never send this anywhere else. */
export function getSnapshot(db: Db, now = Date.now()) {
  return db.transaction((tx) => {
    const c = theCommittee(tx);
    const sitting = currentSession(tx, c) ?? null;
    const agendas = tx.select().from(agenda).where(eq(agenda.committeeId, c.id)).orderBy(asc(agenda.position)).all();
    const marked = marks(tx, sitting?.id);
    const delegations = roster(tx, c.id).map(({ accessCodeHash, accessRevokedAt, removedAt, ...d }) => ({
      ...d,
      removed: !!removedAt,
      access: accessRevokedAt ? "Revoked" : accessCodeHash ? "Issued" : "Not issued",
      attendance: marked.get(d.id)?.status ?? ("pending" as const),
      late: marked.get(d.id)?.late ?? false,
    }));
    const stored = sitting?.agendaId ? readProceedings(tx, sitting.agendaId) : emptyProceedings();
    // A session that is not yet open, or is over, shows no stage of its own.
    const live = sitting?.status === "open" || sitting?.status === "suspended";
    const proceedings = live ? stored : { ...stored, stage: "not_opened" as const };
    return {
      now,
      revision: c.revision,
      committee: { conference: c.conference, name: c.name, abbreviation: c.abbreviation, status: c.status, isDemo: c.isDemo },
      agendas: agendas.map(({ id, code, title }) => ({ id, code, title })),
      sessions: tx
        .select({ id: session.id, number: session.number, status: session.status, agendaId: session.agendaId })
        .from(session)
        .orderBy(asc(session.number))
        .all(),
      session: sitting && { id: sitting.id, number: sitting.number, status: sitting.status, agendaId: sitting.agendaId },
      delegations,
      counts: tallyMembers(delegations.filter((d) => !d.removed)),
      proceedings,
      documents: approvedDocuments(tx),
      legislation: publicLegislation(tx, sitting?.status === "open" || sitting?.status === "suspended" ? sitting.id : null),
      votes: publicVotes(tx),
      moves: live ? movesFrom(proceedings.stage, proceedings.resumeStage) : [],
      durations: readDurations(tx),
    };
  });
}
export type Snapshot = ReturnType<typeof getSnapshot>;

type Change = { action: string; subject?: string; detail?: unknown };

/** Commands that manage sessions, agendas, settings and the roster. */
function administer(tx: Tx, actor: Actor, command: Command, c: typeof committee.$inferSelect, now: number): Change | null {
  const sitting = currentSession(tx, c);
  const busy = sitting?.status === "open" || sitting?.status === "suspended";
  const agendaOf = (id: number) =>
    tx.select().from(agenda).where(and(eq(agenda.id, id), eq(agenda.committeeId, c.id))).get() ?? refuse("That agenda does not exist.");
  const setCommittee = (values: Partial<typeof committee.$inferInsert>) => tx.update(committee).set(values).where(eq(committee.id, c.id)).run();
  const setSession = (values: Partial<typeof session.$inferInsert>) =>
    tx.update(session).set({ ...values, revision: sitting!.revision + 1 }).where(eq(session.id, sitting!.id)).run();
  const inState = (...status: string[]) => (sitting && status.includes(sitting.status) ? sitting : refuse("The session is not in a state that allows this."));
  const found = (id: number) =>
    tx.select().from(delegation).where(and(eq(delegation.id, id), eq(delegation.committeeId, c.id))).get() ?? refuse("That delegation is not on the roster.");
  const codeTaken = (code: string, except?: number) => {
    const other = tx.select().from(delegation).where(and(eq(delegation.committeeId, c.id), eq(delegation.code, code))).get();
    if (other && other.id !== except)
      refuse(other.removedAt ? `${code} belongs to a removed delegation (${other.name}). Restore it instead.` : `${code} is already used by ${other.name}.`);
  };

  switch (command.type) {
    case "session.create": {
      const item = agendaOf(command.agendaId);
      const last = tx.select().from(session).orderBy(desc(session.number)).get();
      const made = tx.insert(session).values({ committeeId: c.id, agendaId: item.id, number: (last?.number ?? 0) + 1 }).returning().get();
      if (!busy) setCommittee({ currentSessionId: made.id });
      return { action: "session.created", subject: `Session ${made.number}`, detail: { agenda: item.code } };
    }
    case "session.select": {
      if (busy) refuse("Adjourn the open session first.");
      const chosen = tx.select().from(session).where(and(eq(session.id, command.sessionId), eq(session.committeeId, c.id))).get() ?? refuse("That session does not exist.");
      setCommittee({ currentSessionId: chosen.id });
      return { action: "session.selected", subject: `Session ${chosen.number}` };
    }
    case "session.setAgenda": {
      const s = inState("scheduled");
      const item = agendaOf(command.agendaId);
      setSession({ agendaId: item.id });
      return { action: "session.agenda_selected", subject: `Session ${s.number}`, detail: { agenda: item.code } };
    }
    case "session.open": {
      const s = inState("scheduled");
      const agendaId = s.agendaId ?? refuse("Select an agenda first.");
      setSession({ status: "open", openedAt: new Date(now) });
      setCommittee({ status: "open", currentSessionId: s.id });
      writeProceedings(tx, agendaId, openProceedings(readProceedings(tx, agendaId)), now);
      return { action: "session.opened", subject: `Session ${s.number}` };
    }
    case "session.suspend": {
      const s = inState("open");
      const state = readProceedings(tx, s.agendaId!);
      pauseAll(state, now);
      writeProceedings(tx, s.agendaId!, state, now);
      setSession({ status: "suspended" });
      setCommittee({ status: "suspended" });
      return { action: "session.suspended", subject: `Session ${s.number}` };
    }
    case "session.resume": {
      const s = inState("suspended");
      setSession({ status: "open" });
      setCommittee({ status: "open" });
      return { action: "session.resumed", subject: `Session ${s.number}` };
    }
    case "session.adjourn": {
      const s = inState("open", "suspended");
      writeProceedings(tx, s.agendaId!, adjournProceedings(readProceedings(tx, s.agendaId!), now), now);
      lapseDeliberation(tx);
      const unfinished = activeVote(tx);
      if (unfinished) cancelVoteRecord(tx, actor, unfinished);
      setSession({ status: "adjourned", closedAt: new Date(now) });
      setCommittee({ status: "adjourned" });
      return { action: "session.adjourned", subject: `Session ${s.number}` };
    }
    case "agenda.rename": {
      const item = agendaOf(command.agendaId);
      tx.update(agenda).set({ title: command.title, revision: item.revision + 1 }).where(eq(agenda.id, item.id)).run();
      return { action: "agenda.renamed", subject: `Agenda ${item.code}`, detail: { from: item.title, to: command.title } };
    }
    case "settings.durations": {
      const from = readDurations(tx);
      const row = { value: JSON.stringify(command.durations), updatedAt: new Date(now) };
      tx.insert(systemSettings).values({ key: "speaking.durations", ...row }).onConflictDoUpdate({ target: systemSettings.key, set: row }).run();
      return { action: "settings.durations", detail: { from, to: command.durations } };
    }
    case "roster.add": {
      codeTaken(command.code);
      const { code, name, voting, position } = command;
      tx.insert(delegation).values({ committeeId: c.id, code, name, voting, position, fullName: command.fullName || name }).run();
      return { action: "roster.added", subject: name, detail: { code, voting } };
    }
    case "roster.update": {
      const before = found(command.delegationId);
      codeTaken(command.code, before.id);
      const { code, name, voting, position } = command;
      const after = { code, name, voting, position, fullName: command.fullName || name };
      // An observer cannot stay marked present and voting.
      if (!voting && sitting && marks(tx, sitting.id).get(before.id)?.status === "present_voting")
        refuse(`Mark ${before.name} present before making it an observer.`);
      tx.update(delegation).set({ ...after, revision: before.revision + 1 }).where(eq(delegation.id, before.id)).run();
      const { fullName, voting: v, position: p } = before;
      return { action: "roster.updated", subject: name, detail: { from: { code: before.code, name: before.name, fullName, voting: v, position: p }, to: after } };
    }
    case "roster.remove": {
      const d = found(command.delegationId);
      if (d.removedAt) refuse(`${d.name} is already removed.`);
      for (const item of tx.select().from(agenda).all()) {
        const state = readProceedings(tx, item.id);
        const timers = [state.floor, state.aside, state.interrupted?.floor];
        if (timers.some((t) => t && t.delegationId === d.id && t.status !== "ended")) refuse(`${d.name} has the floor. Finish that first.`);
        for (const entry of Object.values(state.queues).flat())
          if (entry.delegationId === d.id && entry.status !== "spoken") entry.status = "removed";
        writeProceedings(tx, item.id, state, now);
      }
      tx.update(delegation).set({ removedAt: new Date(now), revision: d.revision + 1 }).where(eq(delegation.id, d.id)).run();
      return { action: "roster.removed", subject: d.name };
    }
    case "roster.restore": {
      const d = found(command.delegationId);
      if (!d.removedAt) refuse(`${d.name} is on the roster.`);
      tx.update(delegation).set({ removedAt: null, revision: d.revision + 1 }).where(eq(delegation.id, d.id)).run();
      return { action: "roster.restored", subject: d.name };
    }
    case "roster.import": {
      const { rows, errors } = parseRoster(command.csv);
      if (errors.length) refuse(errors.slice(0, 5).join(" "));
      const marked = marks(tx, sitting?.id);
      const existing = new Map(roster(tx, c.id).map((d) => [d.code, d]));
      let added = 0;
      for (const row of rows) {
        const old = existing.get(row.code);
        const position = row.position ?? old?.position ?? 0;
        const values = { code: row.code, name: row.name, fullName: row.fullName, voting: row.voting, position };
        if (!old) {
          tx.insert(delegation).values({ committeeId: c.id, ...values }).run();
          added++;
        } else {
          if (!row.voting && marked.get(old.id)?.status === "present_voting") refuse(`Mark ${old.name} present before making it an observer.`);
          tx.update(delegation).set({ ...values, removedAt: null }).where(eq(delegation.id, old.id)).run();
        }
      }
      return { action: "roster.imported", detail: { added, updated: rows.length - added, codes: rows.map((r) => r.code) } };
    }
    default:
      return null;
  }
}

/** Business that waits until the vote in hand is confirmed or cancelled. */
const HELD_BY_A_VOTE = new Set<Command["type"]>(["stage.move", "debate.open", "debate.step", "debate.close", "motion.openVote", "motion.consensus", "consultation.close"]);

/** The verified resolution of this agenda, still undisposed, or a refusal. */
function debatable(tx: Tx, documentId: number, agendaId: number) {
  const doc = verified(tx, documentId) ?? refuse("Only a verified resolution can be debated.");
  if (doc.agendaId !== agendaId) refuse("That resolution belongs to the other agenda.");
  return doc;
}

/**
 * Commands handled by the procedural engine. `confirming` is set when a vote on a
 * motion is being confirmed from its ballots rather than from a count typed here.
 */
function proceed(tx: Tx, actor: Actor, command: Command, c: typeof committee.$inferSelect, now: number, confirming?: number): Change {
  const sitting = currentSession(tx, c) ?? refuse("There is no session.");
  const agendaId = sitting.agendaId ?? refuse("Select an agenda first.");
  const marked = marks(tx, sitting.id);
  const members: Member[] = roster(tx, c.id)
    .filter((d) => !d.removedAt)
    .map((d) => ({ id: d.id, name: d.name, voting: d.voting, attendance: marked.get(d.id)?.status ?? "pending" }));
  // Amendment business lives outside the agenda's record; its rules on the order of proceedings apply here.
  if (HELD_BY_A_VOTE.has(command.type)) {
    if (openVote(tx)) refuse("An amendment is being voted on. Record or cancel that vote first.");
    if (activeVote(tx)) refuse("A vote is in hand. Confirm or cancel it first.");
  }
  const current = readProceedings(tx, agendaId);
  const toFinalVote = (command.type === "stage.move" && command.to === "voting") || (command.type === "debate.step" && command.step === "voting");
  if (toFinalVote) {
    const doc = current.debate && verified(tx, current.debate.documentId);
    const reason = (doc && resolutionBlock(tx, doc)) || finalVoteRefusal(tx, sitting.id);
    if (reason) refuse(reason);
    if (doc?.state?.disposition) refuse(`${doc.reference} has been ${doc.state.disposition}. It is not voted on again.`);
  }
  if (command.type === "debate.step" && current.debate) {
    const doc = verified(tx, current.debate.documentId);
    const done = doc && (doc.state?.disposition ?? (doc.state?.scrappedAt ? "scrapped" : null));
    if (done && command.step !== "disposition") refuse(`${doc.reference} has been ${done}. Take it off the floor.`);
    if (!done && command.step === "disposition") refuse("It has not been disposed of. Take the final vote, adopt by consensus, or record it as withdrawn.");
  }
  let parties;
  if (command.type === "debate.open") {
    const doc = debatable(tx, command.documentId, agendaId);
    const done = doc.state?.disposition ?? (doc.state?.scrappedAt ? "scrapped" : null);
    if (done) refuse(`${doc.reference} has been ${done}. It cannot be debated again.`);
    const ids = (list: { delegationId: number | null }[]) => list.flatMap((p) => p.delegationId ?? []);
    parties = { documentId: doc.id, reference: doc.reference, main: ids(doc.resolution.mainSubmitters), co: ids(doc.resolution.coSubmitters) };
  }
  if (command.type === "amendment.speech" && !readDeliberation(tx, sitting.id)?.amendmentId) refuse("Present an amendment first.");
  const { state, event } = apply(current, command as Parameters<typeof apply>[1], {
    resolution: parties,
    now,
    sessionId: sitting.id,
    sessionStatus: sitting.status,
    members,
    durations: readDurations(tx),
  });
  if (command.type === "attendance.mark") {
    const late = !!(event.detail as { late: boolean }).late || !!marked.get(command.delegationId)?.late;
    const row = { status: command.status, late, updatedAt: new Date(now) };
    tx.insert(attendance)
      .values({ sessionId: sitting.id, delegationId: command.delegationId, ...row })
      .onConflictDoUpdate({ target: [attendance.sessionId, attendance.delegationId], set: row })
      .run();
  }
  syncMotionVote(tx, actor, command, current, state, members, sitting.id, now, confirming);
  writeProceedings(tx, agendaId, state, now);
  if (state.stage !== current.stage && state.stage !== "amendments") leaveAmendments(tx);
  return event;
}

/** Every vote on a motion goes through the shared vote record. The engine has already applied the rules. */
function syncMotionVote(tx: Tx, actor: Actor, command: Command, before: Proceedings, after: Proceedings, members: Member[], sessionId: number, now: number, confirming?: number) {
  if (!("motionId" in command)) return;
  const motion = after.motions.find((m) => m.id === command.motionId)!;
  const subjectRef = `${before.motions.find((m) => m.id === motion.id)!.sessionId}:${motion.id}`;
  const question = motion.topic ? `${MOTION_LABELS[motion.type]}: ${motion.topic}` : MOTION_LABELS[motion.type];
  const opening = { category: "procedural" as const, subjectRef, question, members, sessionId };
  const row = activeFor(tx, "procedural", subjectRef);
  switch (command.type) {
    case "motion.openVote":
      openVoteRecord(tx, actor, opening, now);
      return;
    case "motion.consensus":
      recordConsensus(tx, actor, opening, now);
      return;
    case "motion.cancelVote":
    case "motion.dismiss":
      if (row) cancelVoteRecord(tx, actor, row);
      return;
    case "motion.record": {
      // A vote left open by an earlier version of the application has no record.
      let open = row ?? refuse("This vote has no ballot record. Cancel the vote and open it again.");
      if (confirming !== open.id) {
        if (open.method !== "physical_aggregate") refuse("This vote is taken by ballot. Close and confirm it in the ballot panel.");
        if (open.status !== "open") refuse("The count is already closed. Confirm or cancel it in the ballot panel.");
        const counted = checkCounts("procedural", electorateOf(open), { for: command.votesFor, against: command.votesAgainst, abstain: 0, invalid: 0 });
        open = closeVoteRecord(tx, actor, open, members, now, counted);
      }
      confirmVoteRecord(tx, actor, open, now);
      return;
    }
  }
}

/** One command inside a transaction already begun: apply, move the revision on, record it. */
function commit(tx: Tx, actor: Actor, command: Command, c: typeof committee.$inferSelect, now: number, confirming?: number) {
  const change = administer(tx, actor, command, c, now) ?? proceed(tx, actor, command, c, now, confirming);
  const revision = c.revision + 1;
  tx.update(committee).set({ revision }).where(eq(committee.id, c.id)).run();
  recordAudit(tx, {
    actorKind: "eb",
    actorId: actor.id,
    actorLabel: actor.name,
    action: change.action,
    subject: change.subject,
    detail: { revision, session: currentSession(tx, theCommittee(tx))?.number, ...(change.detail !== undefined && { change: change.detail }) },
  });
  return revision;
}

/** Applies one command for one Board member and returns the new revision. */
export function execute(db: Db, actor: Actor, expectedRevision: number, command: Command, now = Date.now()): number {
  try {
    return db.transaction(
      (tx) => {
        const c = theCommittee(tx);
        if (c.revision !== expectedRevision) throw new ConflictError(c.revision);
        return commit(tx, actor, command, c, now);
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    // The voting rules are procedural rules to whoever sent the command.
    if (error instanceof VotingError) throw new ProceduralError(error.message);
    throw error;
  }
}

/** Confirms the ballots on a motion: the counts come from the closed vote, never from the request. */
export function confirmMotionVote(tx: Tx, actor: Actor, voteId: number, motionId: string, tally: VoteTally, now: number) {
  commit(tx, actor, { type: "motion.record", motionId, votesFor: tally.for, votesAgainst: tally.against }, theCommittee(tx), now, voteId);
}

export function cancelMotionVote(tx: Tx, actor: Actor, motionId: string, now: number) {
  commit(tx, actor, { type: "motion.cancelVote", motionId }, theCommittee(tx), now);
}

/** A change to the record made outside a command: the screens must still see it as new. */
export function touchCommittee(tx: Tx) {
  const c = theCommittee(tx);
  tx.update(committee).set({ revision: c.revision + 1 }).where(eq(committee.id, c.id)).run();
}

/** Moves the debate on a resolution to a step that follows from a recorded decision. */
export function setDebateStep(tx: Tx, agendaId: number, documentId: number, step: DebateStep, now: number) {
  const state = readProceedings(tx, agendaId);
  if (state.debate?.documentId !== documentId) return;
  state.debate.step = step;
  if (state.stage === "voting") state.stage = "formal_debate";
  writeProceedings(tx, agendaId, state, now);
}
