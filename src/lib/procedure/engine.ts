/**
 * The procedural rules, as one function from (record, command, facts) to the new
 * record. No database, clock or network: the server supplies the time and the
 * attendance, so every rule can be tested directly.
 */
import { carries, hasQuorum, simpleMajority } from "../majority";
import type { Command } from "./commands";
import { canMove, CONSULTATIONS } from "./machine";
import { newTimer, remainingMs, reset, start, stop, type Timer } from "./timer";
import {
  DEBATE_ROLES,
  DEBATE_STEPS,
  DISRUPTION_ORDER,
  DURATION_LABELS,
  isPresent,
  MOTION_LABELS,
  STAGE_LABELS,
  type Attendance,
  type DebateStep,
  type Durations,
  type Entry,
  type Motion,
  type Proceedings,
  type QueueName,
  type Stage,
} from "./types";

export class ProceduralError extends Error {}
function refuse(message: string): never {
  throw new ProceduralError(message);
}

export type Member = { id: number; name: string; voting: boolean; attendance: Attendance };
export type Context = {
  now: number;
  sessionId: number;
  sessionStatus: "scheduled" | "open" | "suspended" | "adjourned";
  /** Registered delegations in roll call order. */
  members: Member[];
  durations: Durations;
  /** The verified parties of the resolution named by `debate.open`. */
  resolution?: { documentId: number; reference: string; main: number[]; co: number[] };
};
export type EngineEvent = { action: string; subject?: string; detail?: unknown };

type SessionCommand = Extract<Command["type"], `session.${string}` | `roster.${string}` | `agenda.${string}` | `settings.${string}`>;
export type ProceduralCommand = Exclude<Command, { type: SessionCommand }>;

export function tallyMembers(members: Member[]) {
  const voting = members.filter((m) => m.voting);
  const present = members.filter((m) => isPresent(m.attendance));
  const votingPresent = voting.filter((m) => isPresent(m.attendance)).length;
  return {
    registered: voting.length,
    present: present.length,
    votingPresent,
    presentAndVoting: present.filter((m) => m.attendance === "present_voting").length,
    pending: members.filter((m) => m.attendance === "pending").length,
    quorumNeeded: simpleMajority(voting.length),
    quorum: hasQuorum(votingPresent, voting.length),
  };
}

const member = (ctx: Context, id: number) => ctx.members.find((m) => m.id === id) ?? refuse("That delegation is not on the roster.");
function presentMember(ctx: Context, id: number) {
  const m = member(ctx, id);
  return isPresent(m.attendance) ? m : refuse(`${m.name} is not marked present.`);
}
const needQuorum = (ctx: Context) => {
  const t = tallyMembers(ctx.members);
  if (!t.quorum) refuse(`No quorum. ${t.votingPresent} voting delegations are present and ${t.quorumNeeded} are needed.`);
};

const newId = (s: Proceedings, prefix: string) => `${prefix}${s.nextId++}`;
const live = (t: Timer | null): t is Timer => !!t && t.status !== "ended";
/** A speech has begun and not finished. */
export const speechInProgress = (s: Proceedings) => !!s.floor && (s.floor.status === "running" || s.floor.status === "paused");

export function queueInUse(s: Proceedings): QueueName | null {
  if (s.stage === "opening_speeches") return "opening";
  if (s.stage === "moderated" || s.stage === "round_robin") return "consultation";
  if (s.stage === "formal_debate" || s.stage === "amendments") return "debate";
  return null;
}

const findEntry = (s: Proceedings, queue: QueueName, id: string) =>
  s.queues[queue].find((e) => e.id === id && e.status !== "removed") ?? refuse("That speaker is no longer in the queue.");
const entryById = (s: Proceedings, id: string | null) =>
  id ? Object.values(s.queues).flat().find((e) => e.id === id) : undefined;

/** Stops the floor for good and marks its place in the queue as used. */
function endFloor(s: Proceedings, now: number) {
  if (s.aside) s.aside = null;
  if (!live(s.floor)) return;
  stop(s.floor, now, "ended");
  const entry = entryById(s, s.floor.entryId);
  if (entry?.status === "current") entry.status = "spoken";
}

/** Gives up the floor without the speech having happened: the entry goes back to the queue. */
function releaseFloor(s: Proceedings, now: number) {
  if (s.floor?.status === "ready") {
    const entry = entryById(s, s.floor.entryId);
    if (entry?.status === "current") entry.status = "queued";
  } else endFloor(s, now);
  s.floor = null;
  s.aside = null;
}

export function pauseAll(s: Proceedings, now: number) {
  for (const t of [s.block, s.floor, s.aside]) if (t?.status === "running") stop(t, now, "paused");
}

function addEntry(s: Proceedings, queue: QueueName, delegationId: number, role?: Entry["role"]) {
  const entry: Entry = { id: newId(s, "e"), delegationId, status: "queued", ...(role && { role }) };
  const list = s.queues[queue];
  // Formal debate keeps its order: a submitter added late still goes ahead of the floor speeches.
  const rank = (r: Entry["role"]) => (r === "main_submitter" ? 0 : r === "co_submitter" ? 1 : 2);
  const before = role ? list.findIndex((e) => e.status === "queued" && rank(e.role) > rank(role)) : -1;
  list.splice(before < 0 ? list.length : before, 0, entry);
  return entry;
}

const waiting = (e: Entry) => e.status === "queued" || e.status === "current" || e.status === "skipped";

/** Opening speeches follow roll call order. Delegations not present are left out. */
function generateOpening(s: Proceedings, ctx: Context) {
  for (const m of ctx.members) {
    if (isPresent(m.attendance) && !s.queues.opening.some((e) => e.delegationId === m.id && e.status !== "removed")) addEntry(s, "opening", m.id);
  }
  s.openingGenerated = true;
}

export function queueKind(queue: QueueName, entry: Entry, s: Proceedings): { kind: string; key: keyof Durations; label: string; seconds?: number } {
  if (queue === "opening") return { kind: "opening", key: "opening", label: "Opening speech" };
  if (queue === "consultation") {
    const robin = s.consultation?.type === "round_robin";
    return { kind: robin ? "round_robin" : "consultation", key: robin ? "round_robin" : "consultation_speaker", label: robin ? "Round robin" : "Consultation speech", seconds: s.consultation?.speakerSeconds };
  }
  const role = entry.role ?? "for";
  const key = role === "main_submitter" || role === "co_submitter" ? role : "for_against";
  return { kind: role, key, label: role === "for" || role === "against" ? `Speech ${role}` : `${DEBATE_ROLES[role]} speech` };
}

/** Which speakers the step in hand calls. For and against alternate unless the Board names a side. */
function roleDue(s: Proceedings, ctx: Context, asked?: Entry["role"]): Entry["role"][] | null {
  if (asked) return [asked];
  const step = s.debate?.step;
  if (step === "main_speech") return ["main_submitter"];
  if (step === "co_speeches") return ["co_submitter"];
  if (step !== "for_against") return null;
  const last = [...s.queues.debate].reverse().find((e) => (e.role === "for" || e.role === "against") && (e.status === "spoken" || e.status === "current"));
  const sides: Entry["role"][] = last?.role === "for" ? ["against", "for"] : ["for", "against"];
  const due = sides.find((side) => s.queues.debate.some((e) => e.role === side && e.status === "queued" && isPresent(member(ctx, e.delegationId).attendance)));
  return [due ?? "for"];
}

function recognize(s: Proceedings, ctx: Context, queue: QueueName, entryId?: string, role?: Entry["role"]): EngineEvent {
  if (queueInUse(s) !== queue) refuse("That speakers list is not in use at this stage.");
  if (s.aside) refuse("Close the question in hand first.");
  const current = s.floor;
  if (current && current.status === "ready") {
    if (current.entryId) refuse("The recognised speaker has not spoken yet. Start the clock, or skip them.");
  } else if (live(current)) {
    // Moving on from a speech that has run out of time is the ordinary next-speaker press.
    if (current.status === "running" && remainingMs(current, ctx.now) > 0) refuse("The speaker still has time. Pause or end the speech first.");
  }
  const roles = queue === "debate" ? roleDue(s, ctx, role) : null;
  const entry = entryId
    ? findEntry(s, queue, entryId)
    : (s.queues[queue].find((e) => e.status === "queued" && (!roles || roles.includes(e.role)) && isPresent(member(ctx, e.delegationId).attendance)) ??
      refuse("No present delegation is waiting in this queue."));
  if (entry.status !== "queued" && entry.status !== "skipped") refuse("That delegation has already been recognised.");
  const m = presentMember(ctx, entry.delegationId);
  endFloor(s, ctx.now);
  const spec = queueKind(queue, entry, s);
  entry.status = "current";
  s.floor = newTimer(spec.kind, spec.label, spec.seconds ?? s.times[spec.key] ?? ctx.durations[spec.key], m.id, entry.id);
  return { action: "speaker.recognized", subject: m.name, detail: { queue, entry: entry.id } };
}

function moveStage(s: Proceedings, ctx: Context, to: Stage): EngineEvent {
  const from = s.stage;
  if (CONSULTATIONS.includes(from)) refuse("Close the consultation first.");
  if (!canMove(from, to)) refuse(`${STAGE_LABELS[from]} cannot move to ${STAGE_LABELS[to].toLowerCase()}.`);
  if (speechInProgress(s)) refuse("End the current speech first.");
  if (to !== "roll_call") needQuorum(ctx);
  releaseFloor(s, ctx.now);
  s.block = to === "lobbying" ? newTimer("lobbying", "Lobbying", s.times.lobbying ?? ctx.durations.lobbying) : null;
  s.resumeStage = to === "roll_call" ? (from === "opening" ? s.resumeStage : from) : null;
  s.stage = to;
  if (s.debate) {
    // The step follows the stage, whichever control moved it.
    if (to === "amendments") s.debate.step = "deliberation";
    else if (to === "voting") s.debate.step = "voting";
    else if (to === "formal_debate" && (s.debate.step === "deliberation" || s.debate.step === "voting")) s.debate.step = "integrity";
  }
  if (to === "opening_speeches" && !s.openingGenerated) generateOpening(s, ctx);
  return { action: "stage.moved", subject: STAGE_LABELS[to], detail: { from, to } };
}

const STEP_STAGE: Partial<Record<DebateStep, Stage>> = { deliberation: "amendments", voting: "voting" };

/** Puts a resolution on the floor. Its submitters are listed from the verified text. */
function openDebate(s: Proceedings, ctx: Context, documentId: number): EngineEvent {
  const r = ctx.resolution;
  if (!r || r.documentId !== documentId) refuse("Only a verified resolution of this agenda can be debated.");
  if (s.debate?.documentId === documentId) refuse(`${r.reference} is already on the floor.`);
  if (CONSULTATIONS.includes(s.stage)) refuse("Close the consultation first.");
  if (speechInProgress(s)) refuse("End the current speech first.");
  if (s.stage !== "formal_debate") moveStage(s, ctx, "formal_debate");
  needQuorum(ctx);
  releaseFloor(s, ctx.now);
  const before = s.queues.debate;
  if (s.debate) s.debateQueues[s.debate.documentId] = before;
  const kept = s.debateQueues[documentId];
  if (kept) s.queues.debate = kept;
  else {
    // Speakers listed before any resolution was on the floor are kept after the submitters.
    const early = s.debate ? [] : before;
    s.queues.debate = [];
    const roster = new Set(ctx.members.map((m) => m.id));
    for (const [ids, role] of [[r.main, "main_submitter"], [r.co, "co_submitter"]] as const)
      for (const delegationId of ids)
        if (roster.has(delegationId) && !s.queues.debate.some((e) => e.delegationId === delegationId)) addEntry(s, "debate", delegationId, role);
    s.queues.debate.push(...early.filter((e) => e.role === "for" || e.role === "against"));
  }
  s.debate = { documentId, step: "introduction" };
  return { action: "debate.opened", subject: r.reference, detail: { documentId } };
}

const eligibility = (ctx: Context) => {
  needQuorum(ctx);
  const eligible = tallyMembers(ctx.members).votingPresent;
  return { eligible, needed: simpleMajority(eligible), at: ctx.now };
};

function findMotion(s: Proceedings, id: string, ...status: Motion["status"][]) {
  const motion = s.motions.find((m) => m.id === id) ?? refuse("That motion is not on record.");
  return status.includes(motion.status) ? motion : refuse("That motion has already been disposed of, or is not at that step.");
}

function checkCanCarry(s: Proceedings, motion: Motion) {
  const consultation = ["moderated", "unmoderated", "round_robin"].includes(motion.type);
  if (consultation && s.consultation) refuse("Close the current consultation before carrying another.");
  if (consultation && (s.stage === "opening" || s.stage === "roll_call")) refuse("Finish the roll call before a consultation.");
  if ((consultation || motion.type === "lobbying" || motion.type === "formal_debate") && speechInProgress(s)) refuse("End the current speech first.");
  if ((motion.type === "lobbying" || motion.type === "formal_debate") && !canMove(s.stage, motion.type))
    refuse(`${STAGE_LABELS[motion.type]} cannot follow ${STAGE_LABELS[s.stage].toLowerCase()}.`);
}

/** What a carried motion does by itself. Suspension and adjournment are left to the Board's own control. */
function carryOut(s: Proceedings, ctx: Context, motion: Motion) {
  const { type } = motion;
  if (type === "moderated" || type === "unmoderated" || type === "round_robin") {
    // No speech is in progress here. A speaker recognised but not yet started is kept for afterwards.
    if (s.block?.status === "running") stop(s.block, ctx.now, "paused");
    s.interrupted = { stage: s.stage, block: s.block, floor: s.floor };
    s.floor = null;
    s.aside = null;
    s.stage = type;
    s.consultation = { type, topic: motion.topic, speakerSeconds: motion.speakerSeconds };
    s.queues.consultation = [];
    s.block = type === "round_robin" ? null : newTimer(type, MOTION_LABELS[type], motion.totalSeconds);
    if (type === "round_robin") for (const m of ctx.members) if (isPresent(m.attendance)) addEntry(s, "consultation", m.id);
  } else if (type === "lobbying" || type === "formal_debate") {
    if (type === "lobbying") s.times.lobbying = motion.totalSeconds;
    else Object.assign(s.times, motion.times);
    moveStage(s, ctx, type);
  }
  // A motion that changes the business disposes of the others waiting with it.
  if (type !== "other") for (const m of s.motions) if (m.status === "proposed") m.status = "superseded";
}

/** Waiting motions, in the order they are to be voted. */
export const waitingMotions = (s: Proceedings) => s.motions.filter((m) => m.status === "proposed");

/** Whether `a` is put before `b`: by kind, then the longer, then the one with more speakers. */
function precedes(a: Motion, b: Motion) {
  const rank = (m: Motion) => DISRUPTION_ORDER.indexOf(m.type);
  if (rank(a) !== rank(b)) return rank(a) < rank(b);
  if (a.totalSeconds !== b.totalSeconds) return a.totalSeconds > b.totalSeconds;
  return a.speakerSeconds < b.speakerSeconds;
}

const CLOCK_KEYS: Record<string, keyof Durations> = {
  opening: "opening",
  consultation: "consultation_speaker",
  round_robin: "round_robin",
  main_submitter: "main_submitter",
  co_submitter: "co_submitter",
  for: "for_against",
  against: "for_against",
  lobbying: "lobbying",
  moderated: "consultation_total",
  unmoderated: "consultation_total",
  poi: "poi",
  followup: "poi",
  question: "question",
  answer: "answer",
  contention: "contention",
  amendment_justification: "amendment_justification",
  amendment_contention: "contention",
  amendment_for: "for_against",
  amendment_against: "for_against",
};

function target(s: Proceedings, name: "block" | "floor" | "aside"): Timer {
  return s[name] ?? refuse("There is no clock there.");
}

function handle(s: Proceedings, command: ProceduralCommand, ctx: Context): EngineEvent {
  const { now } = ctx;
  switch (command.type) {
    case "stage.move":
      return moveStage(s, ctx, command.to);

    case "queue.add": {
      const m = presentMember(ctx, command.delegationId);
      if (command.queue === "debate" && !command.role) refuse("Choose whether this is a submitter, or a speech for or against.");
      if (command.queue === "consultation" && !s.consultation) refuse("No consultation is in progress.");
      if (s.queues[command.queue].some((e) => e.delegationId === m.id && waiting(e))) refuse(`${m.name} is already in this queue.`);
      addEntry(s, command.queue, m.id, command.queue === "debate" ? command.role : undefined);
      return { action: "queue.added", subject: m.name, detail: { queue: command.queue, role: command.role } };
    }
    case "queue.remove":
    case "queue.skip":
    case "queue.restore":
    case "queue.move": {
      const entry = findEntry(s, command.queue, command.entryId);
      const m = member(ctx, entry.delegationId);
      const from = entry.status;
      if (command.type === "queue.move") {
        const list = s.queues[command.queue];
        // Each side and the submitters are ordered among themselves.
        const movable = list.filter((e) => e.status === "queued" && e.role === entry.role);
        const other = movable[movable.indexOf(entry) + command.by];
        if (entry.status !== "queued" || !other) refuse("That speaker cannot move further.");
        const [a, b] = [list.indexOf(entry), list.indexOf(other)];
        [list[a], list[b]] = [list[b]!, list[a]!];
      } else if (command.type === "queue.restore") {
        if (entry.status !== "skipped") refuse("Only a skipped speaker can be restored.");
        entry.status = "queued";
      } else {
        if (entry.status === "spoken") refuse("That speech has been made and stays on record.");
        if (entry.status === "current") {
          if (s.floor?.entryId === entry.id && speechInProgress(s)) refuse("End the current speech first.");
          if (s.floor?.entryId === entry.id) s.floor = null;
        }
        entry.status = command.type === "queue.skip" ? "skipped" : "removed";
      }
      return { action: command.type, subject: m.name, detail: { queue: command.queue, from, to: entry.status } };
    }
    case "queue.regenerate": {
      if (s.stage !== "opening_speeches") refuse("The opening list is built during opening speeches.");
      generateOpening(s, ctx);
      return { action: "queue.regenerated" };
    }
    case "queue.recognize":
      return recognize(s, ctx, command.queue, command.entryId, command.role);

    case "debate.open":
      return openDebate(s, ctx, command.documentId);
    case "debate.step": {
      const debate = s.debate ?? refuse("No resolution is on the floor.");
      if (CONSULTATIONS.includes(s.stage)) refuse("Close the consultation first.");
      if (speechInProgress(s)) refuse("End the current speech first.");
      const from = debate.step;
      const to = STEP_STAGE[command.step] ?? "formal_debate";
      if (s.stage !== to) {
        if (!canMove(s.stage, to)) moveStage(s, ctx, "formal_debate");
        if (s.stage !== to) moveStage(s, ctx, to);
      } else releaseFloor(s, now);
      debate.step = command.step;
      return { action: "debate.step", subject: DEBATE_STEPS[command.step], detail: { documentId: debate.documentId, from, to: command.step } };
    }
    case "debate.close": {
      const debate = s.debate ?? refuse("No resolution is on the floor.");
      if (speechInProgress(s)) refuse("End the current speech first.");
      releaseFloor(s, now);
      if (s.stage === "amendments" || s.stage === "voting") moveStage(s, ctx, "formal_debate");
      s.debateQueues[debate.documentId] = s.queues.debate;
      s.queues.debate = [];
      s.debate = null;
      return { action: "debate.closed", detail: { documentId: debate.documentId } };
    }
    case "motion.cancelVote": {
      const motion = findMotion(s, command.motionId, "voting");
      motion.status = "proposed";
      delete motion.snapshot;
      return { action: "motion.vote_cancelled", subject: MOTION_LABELS[motion.type] };
    }

    case "timer.start": {
      const t = target(s, command.target);
      if (t.status === "running") refuse("That clock is already running.");
      if (t.status === "ended") refuse("That time has ended. Reset it, or recognise the next speaker.");
      if (command.target === "floor") {
        if (s.aside?.status === "running") refuse("Close the question in hand first.");
        if (s.block?.status === "ready") start(s.block, now);
      }
      start(t, now);
      return { action: "timer.started", subject: t.label };
    }
    case "timer.pause": {
      const t = target(s, command.target);
      if (t.status !== "running") refuse("That clock is not running.");
      stop(t, now, "paused");
      return { action: "timer.paused", subject: t.label, detail: { remainingMs: remainingMs(t, now) } };
    }
    case "timer.reset": {
      const t = target(s, command.target);
      const entry = entryById(s, t.entryId);
      if (entry?.status === "spoken") entry.status = "current";
      const before = remainingMs(t, now);
      reset(t);
      return { action: "timer.reset", subject: t.label, detail: { remainingMs: before } };
    }
    case "timer.end": {
      const t = target(s, command.target);
      if (t.status === "ended") refuse("That time has already ended.");
      if (command.target === "floor") endFloor(s, now);
      else stop(t, now, "ended");
      return { action: "timer.ended", subject: t.label, detail: { remainingMs: remainingMs(t, now) } };
    }
    case "timer.extend": {
      const t = target(s, command.target);
      if (t.status === "ended") refuse("That time has ended. Reset it first.");
      t.extensionMs += command.seconds * 1000;
      return { action: "timer.extended", subject: t.label, detail: { seconds: command.seconds } };
    }
    case "timer.custom": {
      if (speechInProgress(s)) refuse("End the current speech first.");
      const m = command.delegationId === null ? null : presentMember(ctx, command.delegationId);
      releaseFloor(s, now);
      s.floor = newTimer("custom", command.label || "Custom time", command.seconds, m?.id ?? null);
      return { action: "timer.custom", subject: m?.name, detail: { seconds: command.seconds, label: command.label } };
    }
    case "speech.yield": {
      const floor = s.floor;
      if (!floor || !speechInProgress(s) || floor.delegationId === null) refuse("There is no speech to yield.");
      const speaker = member(ctx, floor.delegationId);
      const left = remainingMs(floor, now);
      if (left <= 0) refuse("There is no time left to yield.");
      if (command.to === "delegation") {
        const to = presentMember(ctx, command.delegationId ?? refuse("Choose the delegation receiving the time."));
        if (to.id === speaker.id) refuse("A delegation cannot yield to itself.");
        endFloor(s, now);
        s.floor = newTimer("yield", `Time yielded by ${speaker.name}`, Math.ceil(left / 1000), to.id);
      } else if (command.to === "questions") {
        if (floor.status === "running") stop(floor, now, "paused");
        floor.kind = "questions";
        floor.label = "Yielded to questions";
      } else endFloor(s, now);
      return { action: "speech.yielded", subject: speaker.name, detail: { to: command.to, delegationId: command.delegationId, remainingMs: left } };
    }
    case "aside.open": {
      const m = presentMember(ctx, command.delegationId);
      if (!s.floor) refuse("Nobody has the floor.");
      if (live(s.aside) && s.aside.status !== "ready") refuse("Close the question in hand first.");
      if (s.floor.status === "running") stop(s.floor, now, "paused");
      const [label, key] = {
        poi: ["Point of information", "poi"],
        followup: ["Follow-up", "poi"],
        question: ["Question", "question"],
        answer: ["Answer", "answer"],
        contention: ["Contention", "contention"],
      }[command.kind] as [string, keyof Durations];
      s.aside = newTimer(command.kind, label, ctx.durations[key], m.id);
      start(s.aside, now);
      return { action: "aside.opened", subject: m.name, detail: { kind: command.kind } };
    }
    case "aside.close": {
      const t = s.aside ?? refuse("No question is in hand.");
      s.aside = null;
      return { action: "aside.closed", subject: t.label };
    }

    case "motion.propose": {
      if (s.stage === "opening") refuse("Take the roll call before entertaining motions.");
      const m = presentMember(ctx, command.proposerId);
      const motion: Motion = {
        id: newId(s, "m"),
        sessionId: ctx.sessionId,
        type: command.motion,
        proposerId: m.id,
        topic: command.topic,
        totalSeconds: command.totalSeconds ?? (command.motion === "lobbying" ? (s.times.lobbying ?? ctx.durations.lobbying) : ctx.durations.consultation_total),
        speakerSeconds: command.speakerSeconds ?? (command.motion === "round_robin" ? ctx.durations.round_robin : ctx.durations.consultation_speaker),
        ...(command.motion === "formal_debate" && command.times && { times: command.times }),
        status: "proposed",
        at: now,
      };
      const before = s.motions.findIndex((other) => other.status === "proposed" && precedes(motion, other));
      s.motions.splice(before < 0 ? s.motions.length : before, 0, motion);
      return { action: "motion.proposed", subject: m.name, detail: { type: command.motion, topic: command.topic } };
    }
    case "motion.move": {
      const motion = findMotion(s, command.motionId, "proposed");
      const order = waitingMotions(s);
      const other = order[order.indexOf(motion) + command.by] ?? refuse("That motion cannot move further.");
      const [a, b] = [s.motions.indexOf(motion), s.motions.indexOf(other)];
      [s.motions[a], s.motions[b]] = [s.motions[b]!, s.motions[a]!];
      return { action: "motion.reordered", subject: MOTION_LABELS[motion.type], detail: { by: command.by } };
    }
    case "times.set": {
      const { key, seconds } = command;
      s.times[key] = seconds;
      if (key === "consultation_speaker" && s.consultation?.type === "moderated") s.consultation.speakerSeconds = seconds;
      if (key === "round_robin" && s.consultation?.type === "round_robin") s.consultation.speakerSeconds = seconds;
      // Clocks of this kind that have not finished take the new length; time already used stays used.
      for (const t of [s.block, s.floor, s.aside]) if (t && t.status !== "ended" && CLOCK_KEYS[t.kind] === key) t.durationMs = seconds * 1000;
      return { action: "times.set", subject: DURATION_LABELS[key], detail: { seconds } };
    }
    case "motion.openVote": {
      const motion = findMotion(s, command.motionId, "proposed");
      if (s.motions.some((m) => m.status === "voting")) refuse("Another motion is being voted on.");
      motion.snapshot = eligibility(ctx);
      motion.status = "voting";
      return { action: "motion.vote_opened", subject: MOTION_LABELS[motion.type], detail: motion.snapshot };
    }
    case "motion.record": {
      const motion = findMotion(s, command.motionId, "voting");
      const { eligible, needed } = motion.snapshot!;
      const { votesFor, votesAgainst } = command;
      if (votesFor + votesAgainst > eligible) refuse(`Only ${eligible} delegations are eligible. Check the count.`);
      const passed = carries(votesFor, eligible, needed);
      if (passed) checkCanCarry(s, motion);
      motion.tally = { votesFor, votesAgainst };
      motion.status = passed ? "passed" : "failed";
      if (passed) carryOut(s, ctx, motion);
      return { action: `motion.${motion.status}`, subject: MOTION_LABELS[motion.type], detail: { ...motion.tally, ...motion.snapshot } };
    }
    case "motion.consensus": {
      const motion = findMotion(s, command.motionId, "proposed");
      needQuorum(ctx);
      checkCanCarry(s, motion);
      motion.status = "consensus";
      carryOut(s, ctx, motion);
      return { action: "motion.consensus", subject: MOTION_LABELS[motion.type] };
    }
    case "motion.dismiss": {
      const motion = findMotion(s, command.motionId, "proposed", "voting");
      motion.status = command.as;
      return { action: `motion.${command.as}`, subject: MOTION_LABELS[motion.type] };
    }
    case "consultation.close": {
      const frame = s.interrupted;
      if (!s.consultation || !frame) refuse("No consultation is in progress.");
      endFloor(s, now);
      const type = s.consultation.type;
      s.stage = frame.stage;
      s.block = frame.block;
      s.floor = frame.floor;
      s.consultation = null;
      s.interrupted = null;
      s.queues.consultation = [];
      return { action: "consultation.closed", subject: MOTION_LABELS[type], detail: { resumed: frame.stage } };
    }

    case "amendment.speech": {
      if (s.stage !== "amendments") refuse("Amendment speeches are heard in amendment deliberations.");
      if (speechInProgress(s)) refuse("End the current speech first.");
      const m = presentMember(ctx, command.delegationId);
      const [kind, label, key] = {
        justification: ["amendment_justification", "Justifying the amendment", "amendment_justification"],
        contention: ["amendment_contention", "Contention", "contention"],
        for: ["amendment_for", "Speech for the amendment", "for_against"],
        against: ["amendment_against", "Speech against the amendment", "for_against"],
      }[command.speech] as [string, string, keyof Durations];
      releaseFloor(s, now);
      s.floor = newTimer(kind, label, s.times[key] ?? ctx.durations[key], m.id);
      return { action: "amendment.speaker", subject: m.name, detail: { speech: command.speech } };
    }

    case "point.raise": {
      const m = presentMember(ctx, command.delegationId);
      // Substantive points are heard after the speech, never during it.
      const deferred = command.point === "substantive" && speechInProgress(s);
      s.points.push({ id: newId(s, "p"), sessionId: ctx.sessionId, type: command.point, delegationId: m.id, note: command.note, status: deferred ? "deferred" : "raised", ruling: "", at: now });
      return { action: "point.raised", subject: m.name, detail: { type: command.point, deferred, note: command.note } };
    }
    case "point.hear": {
      const point = s.points.find((p) => p.id === command.pointId && (p.status === "raised" || p.status === "deferred")) ?? refuse("That point is not waiting.");
      if (point.type === "substantive" && speechInProgress(s)) refuse("A substantive point of order is heard after the speech. End the speech first.");
      pauseAll(s, now);
      point.status = "heard";
      return { action: "point.heard", subject: member(ctx, point.delegationId).name, detail: { id: point.id } };
    }
    case "point.rule": {
      const point = s.points.find((p) => p.id === command.pointId && p.status === "heard") ?? refuse("Hear the point before ruling on it.");
      point.status = command.outcome;
      point.ruling = command.ruling;
      return { action: `point.${command.outcome}`, subject: member(ctx, point.delegationId).name, detail: { id: point.id, ruling: command.ruling } };
    }
    case "appeal.raise": {
      const m = presentMember(ctx, command.delegationId);
      if (command.pointId && !s.points.some((p) => p.id === command.pointId && (p.status === "upheld" || p.status === "denied"))) refuse("Appeal lies against a ruling already given.");
      s.appeals.push({ id: newId(s, "a"), sessionId: ctx.sessionId, pointId: command.pointId, delegationId: m.id, note: command.note, status: "pending", at: now });
      return { action: "appeal.raised", subject: m.name, detail: { pointId: command.pointId, note: command.note } };
    }
    case "appeal.decide": {
      const appeal = s.appeals.find((a) => a.id === command.appealId && a.status === "pending") ?? refuse("That appeal has been decided.");
      appeal.status = command.outcome;
      // The threshold for appeals is not specified, so the Board declares the outcome; counts are recorded only.
      if (command.votesFor !== undefined && command.votesAgainst !== undefined) appeal.tally = { votesFor: command.votesFor, votesAgainst: command.votesAgainst };
      return { action: `appeal.${command.outcome}`, subject: member(ctx, appeal.delegationId).name, detail: appeal.tally };
    }

    case "attendance.mark": {
      const m = member(ctx, command.delegationId);
      const from = m.attendance;
      const to = command.status;
      if (from === to) refuse(`${m.name} is already marked that way.`);
      if (to === "present_voting" && !m.voting) refuse(`${m.name} is an observer and cannot be present and voting.`);
      m.attendance = to;
      const arrived = isPresent(to) && !isPresent(from);
      // Late arrivals join the end of an opening list that already exists.
      if (arrived && s.openingGenerated && !s.queues.opening.some((e) => e.delegationId === m.id && e.status !== "removed")) addEntry(s, "opening", m.id);
      return {
        action: from === "pending" ? "attendance.marked" : "attendance.corrected",
        subject: m.name,
        detail: { from, to, late: arrived && s.stage !== "roll_call" && s.stage !== "opening", note: command.note },
      };
    }
  }
}

/** Returns a new record; the one passed in is never changed. */
export function apply(current: Proceedings, command: ProceduralCommand, ctx: Context) {
  if (ctx.sessionStatus === "scheduled") refuse("Open the session first.");
  if (ctx.sessionStatus === "adjourned") refuse("The session is adjourned.");
  if (ctx.sessionStatus === "suspended" && command.type !== "attendance.mark") refuse("The session is suspended. Resume it first.");
  const state = structuredClone(current);
  const members = ctx.members.map((m) => ({ ...m }));
  const event = handle(state, command, { ...ctx, members });
  return { state, event };
}

export function openProceedings(current: Proceedings): Proceedings {
  return { ...structuredClone(current), stage: "opening" };
}

/** Ends the sitting. Queues and records stay with the agenda for its next session. */
export function adjournProceedings(current: Proceedings, now: number): Proceedings {
  const s = structuredClone(current);
  const stage = s.interrupted?.stage ?? s.stage;
  releaseFloor(s, now);
  if (s.interrupted?.floor) {
    s.floor = s.interrupted.floor;
    releaseFloor(s, now);
  }
  for (const m of s.motions) if (m.status === "proposed" || m.status === "voting") m.status = "lapsed";
  for (const p of s.points) if (["raised", "deferred", "heard"].includes(p.status)) p.status = "lapsed";
  for (const a of s.appeals) if (a.status === "pending") a.status = "lapsed";
  if (!["roll_call", "opening", "not_opened"].includes(stage)) s.resumeStage = stage;
  return { ...s, stage: "not_opened", block: null, consultation: null, interrupted: null, queues: { ...s.queues, consultation: [] } };
}
