/** Every write the Board can make, validated on the server before it is considered. */
import { z } from "zod";
import { DEBATE_ROLES, DEBATE_STEPS, DURATION_DEFAULTS, MOTION_LABELS, POINT_LABELS, STAGE_LABELS, type Durations } from "./types";

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];

const id = z.number().int().positive();
const ref = z.string().min(1).max(40);
const text = z.string().trim().max(400);
const seconds = z.number().int().min(5).max(4 * 60 * 60);
const count = z.number().int().min(0).max(1000);
const queue = z.enum(["opening", "consultation", "debate"]);
const target = z.enum(["block", "floor", "aside"]);
const delegationFields = {
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,6}$/, "Code must be 2 to 6 letters or digits."),
  name: z.string().trim().min(1).max(80),
  fullName: z.string().trim().max(160),
  voting: z.boolean(),
  position: z.number().int().min(0).max(9999),
};
const durationShape = Object.fromEntries(keys(DURATION_DEFAULTS).map((k) => [k, seconds])) as Record<keyof Durations, typeof seconds>;

const c = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.object({ type: z.literal(type), ...shape });

export const Command = z.discriminatedUnion("type", [
  c("session.create", { agendaId: id }),
  c("session.select", { sessionId: id }),
  c("session.setAgenda", { agendaId: id }),
  c("session.open", {}),
  c("session.suspend", {}),
  c("session.resume", {}),
  c("session.adjourn", {}),
  c("agenda.rename", { agendaId: id, title: z.string().trim().min(1).max(200) }),
  c("settings.durations", { durations: z.object(durationShape) }),
  c("roster.add", delegationFields),
  c("roster.update", { delegationId: id, ...delegationFields }),
  c("roster.remove", { delegationId: id }),
  c("roster.restore", { delegationId: id }),
  c("roster.import", { csv: z.string().min(1).max(40_000) }),
  c("attendance.mark", { delegationId: id, status: z.enum(["pending", "present", "present_voting", "absent"]), note: text.optional() }),
  c("stage.move", { to: z.enum(keys(STAGE_LABELS)) }),
  c("queue.add", { queue, delegationId: id, role: z.enum(keys(DEBATE_ROLES)).optional() }),
  c("queue.remove", { queue, entryId: ref }),
  c("queue.move", { queue, entryId: ref, by: z.union([z.literal(-1), z.literal(1)]) }),
  c("queue.skip", { queue, entryId: ref }),
  c("queue.restore", { queue, entryId: ref }),
  c("queue.regenerate", {}),
  /** Without an entry, the next in the queue. */
  c("queue.recognize", { queue, entryId: ref.optional(), role: z.enum(keys(DEBATE_ROLES)).optional() }),
  /** Put a verified resolution on the floor of formal debate. */
  c("debate.open", { documentId: id }),
  c("debate.step", { step: z.enum(keys(DEBATE_STEPS)) }),
  c("debate.close", {}),
  /** Withdraws the vote on a motion, not the motion. */
  c("motion.cancelVote", { motionId: ref }),
  c("timer.start", { target }),
  c("timer.pause", { target }),
  c("timer.reset", { target }),
  c("timer.end", { target }),
  c("timer.extend", { target, seconds: z.number().int().min(5).max(3600) }),
  c("timer.custom", { seconds, delegationId: id.nullable(), label: text.max(80) }),
  c("speech.yield", { to: z.enum(["chair", "questions", "delegation"]), delegationId: id.optional() }),
  c("aside.open", { kind: z.enum(["poi", "question", "answer", "followup", "contention"]), delegationId: id }),
  c("aside.close", {}),
  c("motion.propose", { motion: z.enum(keys(MOTION_LABELS)), proposerId: id, topic: text, totalSeconds: seconds.optional(), speakerSeconds: seconds.optional(), times: z.object({ main_submitter: seconds, co_submitter: seconds, for_against: seconds }).partial().optional() }),
  /** Move a waiting motion up or down the order of voting. */
  c("motion.move", { motionId: ref, by: z.union([z.literal(-1), z.literal(1)]) }),
  c("times.set", { key: z.enum(keys(DURATION_DEFAULTS)), seconds }),
  c("motion.openVote", { motionId: ref }),
  c("motion.record", { motionId: ref, votesFor: count, votesAgainst: count }),
  c("motion.consensus", { motionId: ref }),
  c("motion.dismiss", { motionId: ref, as: z.enum(["withdrawn", "out_of_order"]) }),
  c("consultation.close", {}),
  /** A speech on the amendment before the committee. Who speaks, and how often, is at the Board's discretion. */
  c("amendment.speech", { speech: z.enum(["justification", "contention", "for", "against"]), delegationId: id }),
  c("point.raise", { point: z.enum(keys(POINT_LABELS)), delegationId: id, note: text }),
  c("point.hear", { pointId: ref }),
  c("point.rule", { pointId: ref, outcome: z.enum(["upheld", "denied"]), ruling: text }),
  c("appeal.raise", { pointId: ref.nullable(), delegationId: id, note: text }),
  c("appeal.decide", { appealId: ref, outcome: z.enum(["ruling_stands", "ruling_overturned", "withdrawn"]), votesFor: count.optional(), votesAgainst: count.optional() }),
]);

export type Command = z.infer<typeof Command>;
export const CommandRequest = z.object({ expectedRevision: z.number().int().min(0), command: Command });
