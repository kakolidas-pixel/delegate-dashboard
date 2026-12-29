/**
 * The scene library, and the exact shape of everything a Chamber Display may be
 * sent. The content schemas are the public boundary: they are parsed on the way
 * out, and a key they do not name is dropped.
 */
import { z } from "zod";
import { Box } from "../resolution/types";

export type Ground = "green" | "parchment";
type Info = { label: string; ground: Ground; trigger: string; sample?: boolean };

/** `sample` marks a scene whose engine is not built: it can only show labelled sample content. */
export const SCENES = {
  opening: { label: "Opening", ground: "green", trigger: "Automatic when no session is sitting, at the committee opening, and between items of business" },
  roll_call: { label: "Roll call", ground: "green", trigger: "Automatic during the roll call" },
  opening_speeches: { label: "Opening speeches", ground: "green", trigger: "Automatic during opening speeches" },
  motion: { label: "Motion consideration", ground: "parchment", trigger: "Automatic while a motion is proposed and nobody is speaking" },
  moderated: { label: "Moderated caucus", ground: "green", trigger: "Automatic when the motion carries" },
  unmoderated: { label: "Unmoderated caucus", ground: "green", trigger: "Automatic when the motion carries" },
  round_robin: { label: "Round robin", ground: "green", trigger: "Automatic when the motion carries" },
  lobbying: { label: "Lobbying", ground: "green", trigger: "Automatic during lobbying" },
  resolution_intro: { label: "Resolution introduction", ground: "parchment", trigger: "Automatic when a resolution is introduced in formal debate, and between its steps" },
  original_pdf: { label: "Original document", ground: "parchment", trigger: "Automatic at the original document step of formal debate; taken by the Board to turn pages" },
  main_submitter: { label: "Main submitter speech", ground: "green", trigger: "Automatic when the main submitter is recognized" },
  co_submitters: { label: "Co-submitter speeches", ground: "green", trigger: "Automatic when a co-submitter is recognized" },
  for_against: { label: "Speeches for and against", ground: "green", trigger: "Automatic in formal debate" },
  questions: { label: "Questions and answers", ground: "green", trigger: "Automatic when a question, answer or point of information opens" },
  amendment_window: { label: "Amendment submissions", ground: "green", trigger: "Automatic at the submission window step while the window is open" },
  amendment: { label: "Amendment consideration", ground: "parchment", trigger: "Automatic when an amendment is presented in deliberations" },
  amendment_speech: { label: "Amendment speeches", ground: "parchment", trigger: "Automatic during justification, contention and speeches for and against" },
  voting: { label: "Voting", ground: "parchment", trigger: "Automatic while a motion, an amendment or a resolution is being voted on" },
  result: { label: "Voting result", ground: "parchment", trigger: "Never automatic. The Board takes it to publish a result" },
  scrapped: { label: "Resolution scrapped", ground: "parchment", trigger: "Taken by the Board, after declaring a resolution scrapped" },
  announcement: { label: "Announcement", ground: "parchment", trigger: "Never automatic. Written and taken by the Board" },
  intermission: { label: "Intermission", ground: "green", trigger: "Automatic while the session is suspended" },
  adjournment: { label: "Adjournment", ground: "green", trigger: "Automatic when the session is adjourned" },
} as const satisfies Record<string, Info>;

export type SceneId = keyof typeof SCENES;
export const SCENE_IDS = Object.keys(SCENES) as [SceneId, ...SceneId[]];
export const sceneInfo = (id: SceneId): Info => SCENES[id];

/** What the Board may choose when it takes a scene. Kept in the browser until taken. */
export const SceneParams = z.object({
  /** Show labelled sample content instead of the committee record. */
  sample: z.boolean().default(false),
  motionId: z.string().max(40).optional(),
  /** A decided amendment, for publishing its result. */
  amendmentId: z.number().int().positive().optional(),
  /** A confirmed vote on a resolution, for publishing its result. */
  voteId: z.number().int().positive().optional(),
  headline: z.string().trim().max(60).optional(),
  text: z.string().trim().max(280).optional(),
  /** Minutes until proceedings return; the server turns it into a time of day when taken. */
  minutes: z.number().int().min(1).max(240).optional(),
  returnAt: z.number().int().positive().optional(),
  /** The verified draft, for the two document scenes. */
  documentId: z.number().int().positive().optional(),
  page: z.number().int().min(1).max(999).default(1),
  /** How the page meets the wall, how far it is enlarged, and the point held at the centre. */
  fit: z.enum(["page", "width"]).default("page"),
  zoom: z.number().min(1).max(4).default(1),
  x: z.number().min(0).max(1).default(0.5),
  y: z.number().min(0).max(1).default(0),
  /** A temporary highlight. Set by the server, never accepted from a take. */
  marks: z.array(Box).max(200).default([]),
  marksUntil: z.number().int().positive().optional(),
  /** Lay the speaker's clock over the document. */
  clock: z.boolean().default(false),
});
export type SceneParams = z.output<typeof SceneParams>;

export const SceneRequest = z.object({ scene: z.enum(SCENE_IDS), params: SceneParams.default(() => SceneParams.parse({})) });
export type SceneRequest = z.output<typeof SceneRequest>;

export const PDF_FITS = { page: "Fit page", width: "Fit width" } as const;
export type PdfFit = keyof typeof PDF_FITS;
export type PdfFraming = { page: number; fit: PdfFit; zoom: number; x: number; y: number };

export const INTERNET_POLICIES = { unstated: "Not stated", permitted: "Internet use permitted", not_permitted: "Internet use not permitted" } as const;
export type InternetPolicy = keyof typeof INTERNET_POLICIES;

// ---- Public content ----

const posture = z.enum(["absent", "present", "voting", "floor"]);
const who = z.object({ code: z.string(), name: z.string(), fullName: z.string(), posture });
export type Who = z.infer<typeof who>;
const clock = z.object({
  durationMs: z.number(),
  extensionMs: z.number(),
  spentMs: z.number(),
  startedAt: z.number().nullable(),
  status: z.enum(["ready", "running", "paused", "ended"]),
});
export type Clock = z.infer<typeof clock>;
const clause = z.object({ label: z.string(), text: z.string() });
const amendment = z.object({ number: z.string(), by: who, action: z.string(), target: z.string(), originalLabel: z.string(), original: z.string(), proposed: z.string() });
export type AmendmentView = z.infer<typeof amendment>;

const speech = { heading: z.string(), speaker: who.nullable(), label: z.string(), clock: clock.nullable(), next: z.array(who), note: z.string() };

export const SceneContent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("blank") }),
  z.object({ kind: z.literal("opening"), session: z.number().nullable(), line: z.string() }),
  z.object({ kind: z.literal("roll_call"), members: z.array(who), present: z.number(), quorumNeeded: z.number(), quorum: z.boolean(), registered: z.number() }),
  z.object({ kind: z.literal("opening_speeches"), ...speech }),
  z.object({ kind: z.literal("motion"), id: z.string(), waiting: z.array(z.object({ id: z.string(), title: z.string(), by: z.string(), times: z.string() })), title: z.string(), topic: z.string(), proposer: who, totalSeconds: z.number().nullable(), speakerSeconds: z.number().nullable(), requirement: z.string() }),
  z.object({ kind: z.literal("moderated"), topic: z.string(), total: clock.nullable(), ...speech }),
  z.object({ kind: z.literal("unmoderated"), topic: z.string(), total: clock }),
  z.object({ kind: z.literal("round_robin"), topic: z.string(), current: who.nullable(), clock: clock.nullable(), queue: z.array(who.extend({ spoken: z.boolean() })) }),
  z.object({ kind: z.literal("lobbying"), total: clock, internet: z.string(), submissions: z.string() }),
  z.object({ kind: z.literal("resolution_intro"), title: z.string(), documentId: z.string(), main: who, co: z.array(who) }),
  z.object({ kind: z.literal("original_pdf"), title: z.string(), documentId: z.string(), src: z.string(), page: z.number(), fit: z.enum(["page", "width"]), zoom: z.number(), x: z.number(), y: z.number(), marks: z.array(Box), marksUntil: z.number().nullable(), clock: clock.nullable(), speaker: who.nullable() }),
  z.object({ kind: z.literal("main_submitter"), ...speech }),
  z.object({ kind: z.literal("co_submitters"), ...speech }),
  z.object({ kind: z.literal("for_against"), speaker: who.nullable(), side: z.enum(["for", "against"]).nullable(), clock: clock.nullable(), for: z.array(who), against: z.array(who) }),
  z.object({ kind: z.literal("questions"), label: z.string(), questioner: who.nullable(), respondent: who.nullable(), clock: clock.nullable() }),
  z.object({ kind: z.literal("amendment_window"), deadline: z.number(), url: z.string().nullable(), count: z.number(), internet: z.string() }),
  z.object({ kind: z.literal("amendment"), amendment }),
  z.object({ kind: z.literal("amendment_speech"), amendment, speaker: who, label: z.string(), clock }),
  z.object({
    kind: z.literal("voting"),
    others: z.array(z.string()),
    question: z.string(),
    eligible: z.number(),
    needed: z.number(),
    majority: z.string(),
    abstentions: z.string(),
    showColumns: z.boolean().optional(),
    ballots: z.object({ for: z.array(z.string()), against: z.array(z.string()), abstain: z.array(z.string()) }).optional(),
  }),
  z.object({ kind: z.literal("result"), question: z.string(), outcome: z.string(), votesFor: z.number().nullable(), votesAgainst: z.number().nullable(), eligible: z.number(), needed: z.number(), roll: z.array(z.object({ code: z.string(), choice: z.string() })).default([]) }),
  z.object({ kind: z.literal("scrapped"), title: z.string(), documentId: z.string(), affected: z.number(), operative: z.number(), threshold: z.number(), disposition: z.string(), clause: clause.nullable() }),
  z.object({ kind: z.literal("announcement"), headline: z.string(), text: z.string() }),
  z.object({ kind: z.literal("intermission"), returnAt: z.number().nullable(), note: z.string() }),
  z.object({ kind: z.literal("adjournment"), session: z.number().nullable() }),
]);
export type SceneContent = z.infer<typeof SceneContent>;

export const PublicScene = z.object({
  committee: z.object({ conference: z.string(), name: z.string(), abbreviation: z.string() }),
  agenda: z.object({ code: z.string(), title: z.string() }).nullable(),
  agendas: z.array(z.object({ code: z.string(), title: z.string() })),
  sample: z.boolean(),
  content: SceneContent,
});
export type PublicScene = z.infer<typeof PublicScene>;

/** What a display receives: the scene, the server's time, and counters so that a late reply is ignored. */
export type Programme = { now: number; committeeRevision: number; displayRevision: number; scene: PublicScene };
