import type { Timer } from "./timer";

export const STAGE_LABELS = {
  not_opened: "Not opened",
  opening: "Committee opening",
  roll_call: "Roll call",
  opening_speeches: "Opening speeches",
  floor: "Open floor",
  moderated: "Moderated consultation",
  unmoderated: "Unmoderated consultation",
  round_robin: "Round robin",
  lobbying: "Lobbying",
  formal_debate: "Formal debate",
  amendments: "Amendment deliberations",
  voting: "Voting",
} as const;
export type Stage = keyof typeof STAGE_LABELS;

export const DURATION_DEFAULTS = {
  opening: 90,
  main_submitter: 180,
  co_submitter: 120,
  for_against: 90,
  consultation_speaker: 60,
  consultation_total: 600,
  round_robin: 45,
  lobbying: 1800,
  poi: 30,
  question: 30,
  answer: 45,
  amendment_justification: 90,
  contention: 60,
};
export type Durations = typeof DURATION_DEFAULTS;

export const DURATION_LABELS: Record<keyof Durations, string> = {
  opening: "Opening speech",
  main_submitter: "Main submitter speech",
  co_submitter: "Co-submitter speech",
  for_against: "Speech for or against",
  consultation_speaker: "Consultation speaker",
  consultation_total: "Consultation, whole",
  round_robin: "Round robin turn",
  lobbying: "Lobbying",
  poi: "Point of information",
  question: "Question",
  answer: "Answer",
  amendment_justification: "Amendment justification",
  contention: "Contention",
};

export type Attendance = "pending" | "present" | "present_voting" | "absent";
export const ATTENDANCE_LABELS: Record<Attendance, string> = {
  pending: "Pending",
  present: "Present",
  present_voting: "Present and voting",
  absent: "Absent",
};
export const isPresent = (s: Attendance) => s === "present" || s === "present_voting";

export type QueueName = "opening" | "consultation" | "debate";
/** Formal debate is heard in this order: main submitter, co-submitters, then for and against. */
export const DEBATE_ROLES = { main_submitter: "Main submitter", co_submitter: "Co-submitter", for: "For", against: "Against" } as const;
export type DebateRole = keyof typeof DEBATE_ROLES;

export type Entry = {
  id: string;
  delegationId: number;
  status: "queued" | "current" | "spoken" | "skipped" | "removed";
  role?: DebateRole;
};

/** The order of formal debate on one resolution. The Board may go to any step, in either direction. */
export const DEBATE_STEPS = {
  introduction: "Resolution introduction",
  presentation: "Original document",
  main_speech: "Main submitter speech",
  co_speeches: "Co-submitter speeches",
  for_against: "Speeches for and against",
  window: "Amendment submission window",
  review: "Amendment review",
  deliberation: "Amendment deliberations",
  integrity: "Resolution integrity check",
  voting: "Final voting",
  disposition: "Final disposition",
} as const;
export type DebateStep = keyof typeof DEBATE_STEPS;
/** The resolution on the floor. */
export type Debate = { documentId: number; step: DebateStep };

export const MOTION_LABELS = {
  moderated: "Moderated consultation of the whole",
  unmoderated: "Unmoderated consultation of the whole",
  round_robin: "Round robin",
  lobbying: "Move to lobbying",
  formal_debate: "Open formal debate",
  close_debate: "Close debate",
  suspend: "Suspend the session",
  adjourn: "Adjourn the session",
  other: "Other motion",
} as const;
export type MotionType = keyof typeof MOTION_LABELS;

/** Short names for the Board's own screen. */
export const MOTION_SHORT: Record<MotionType, string> = {
  moderated: "Moderated caucus",
  unmoderated: "Unmoderated caucus",
  round_robin: "Round robin",
  lobbying: "Lobbying",
  formal_debate: "Formal debate",
  close_debate: "Close debate",
  suspend: "Suspend",
  adjourn: "Adjourn",
  other: "Other",
};
/**
 * Default order of voting, most disruptive first. The specification does not fix
 * one, so this is a starting order which the Board may change motion by motion.
 */
export const DISRUPTION_ORDER: MotionType[] = ["adjourn", "suspend", "close_debate", "lobbying", "unmoderated", "round_robin", "moderated", "formal_debate", "other"];

export type Tally = { votesFor: number; votesAgainst: number };
/** Captured when voting opens and never recalculated. */
export type Snapshot = { eligible: number; needed: number; at: number };

export type Motion = {
  id: string;
  sessionId: number;
  type: MotionType;
  proposerId: number;
  topic: string;
  totalSeconds: number;
  speakerSeconds: number;
  /** Speaking times a motion for formal debate proposes. */
  times?: Partial<Durations>;
  status: "proposed" | "voting" | "passed" | "failed" | "consensus" | "withdrawn" | "out_of_order" | "lapsed" | "superseded";
  snapshot?: Snapshot;
  tally?: Tally;
  at: number;
};

export const POINT_LABELS = {
  substantive: "Substantive point of order",
  procedural: "Point of order on procedure",
  inquiry: "Parliamentary inquiry",
  privilege: "Point of personal privilege",
} as const;
export type PointType = keyof typeof POINT_LABELS;

export type Point = {
  id: string;
  sessionId: number;
  type: PointType;
  delegationId: number;
  note: string;
  /** `deferred`: a substantive point raised during a speech, waiting for it to finish. */
  status: "raised" | "deferred" | "heard" | "upheld" | "denied" | "lapsed";
  ruling: string;
  at: number;
};

export type Appeal = {
  id: string;
  sessionId: number;
  pointId: string | null;
  delegationId: number;
  note: string;
  status: "pending" | "ruling_stands" | "ruling_overturned" | "withdrawn" | "lapsed";
  tally?: Tally;
  at: number;
};

export type Consultation = { type: "moderated" | "unmoderated" | "round_robin"; topic: string; speakerSeconds: number };

/** Business set aside while a consultation is in progress. */
export type Frame = { stage: Stage; block: Timer | null; floor: Timer | null };

export type Proceedings = {
  stage: Stage;
  /** Where to return after a roll call, including the first roll call of a later session. */
  resumeStage: Stage | null;
  /** Whole-period clock: lobbying or a consultation. */
  block: Timer | null;
  /** Whoever has the floor. */
  floor: Timer | null;
  /** A point of information, question, answer or contention inside the speech. */
  aside: Timer | null;
  consultation: Consultation | null;
  interrupted: Frame | null;
  queues: Record<QueueName, Entry[]>;
  debate: Debate | null;
  /** Speakers lists of resolutions taken off the floor, kept for when they return. */
  debateQueues: Record<string, Entry[]>;
  openingGenerated: boolean;
  /** Times set for this agenda in committee. Anything not here uses the standing default. */
  times: Partial<Durations>;
  motions: Motion[];
  points: Point[];
  appeals: Appeal[];
  nextId: number;
};

export const emptyProceedings = (): Proceedings => ({
  stage: "not_opened",
  resumeStage: null,
  block: null,
  floor: null,
  aside: null,
  consultation: null,
  interrupted: null,
  queues: { opening: [], consultation: [], debate: [] },
  debate: null,
  debateQueues: {},
  openingGenerated: false,
  times: {},
  motions: [],
  points: [],
  appeals: [],
  nextId: 1,
});
