/** What delegations and the Board send about documents and diplomacy, and what they are sent back. */
import { z } from "zod";
import type { Clarification, ReleasedOutcome } from "./adjudication";
import { MAX_TEXT, plainText, RichText } from "./richtext";
import { DOCUMENT_TYPES, id } from "./types";

export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const TYPE_LABELS: Record<DocumentType, string> = { directive: "Directive", communique: "Communiqué", press_release: "Press release", agreement: "Agreement" };
/** The channel that governs submitting each type. */
export const channelOf = (type: DocumentType) => (type === "agreement" ? "signature" : type);
export const ATTRIBUTIONS = ["attributed", "anonymous", "pseudonymous"] as const;
export const MAX_FILES = 5;

const several = z.array(id).max(20);
const delegations = z.array(z.number().int().positive()).max(200);
const documentId = id;
const revision = z.number().int().min(1);
const version = z.number().int().min(1);

export const Content = z.strictObject({
  title: z.string().max(200),
  body: RichText.refine((b) => plainText(b).length <= MAX_TEXT, `A document holds up to ${MAX_TEXT} characters.`),
  attribution: z.enum(ATTRIBUTIONS).default("attributed"),
  pseudonym: z.string().trim().max(80).default(""),
  /** The delegations asked to sign. */
  partyIds: delegations.default([]),
  actorIds: several.default([]),
  /** An addressee written by hand, for someone not in the directory. */
  addressee: z.string().trim().max(200).default(""),
  locationIds: several.default([]),
  customPoints: z
    .array(z.strictObject({ label: z.string().trim().max(80).default(""), coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]) }))
    .max(10)
    .optional(),
  attachmentIds: z.array(id).max(MAX_FILES).default([]),
});
export type Content = z.output<typeof Content>;
/** Everything of a version but its title and text. */
export type Meta = Omit<Content, "title" | "body">;

export const DelegateCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("create"), documentType: z.enum(DOCUMENT_TYPES) }),
  z.strictObject({ type: z.literal("save"), documentId, revision, content: Content }),
  /** Fixes the text and asks the named delegations to sign it. */
  z.strictObject({ type: z.literal("open"), documentId, revision }),
  z.strictObject({ type: z.literal("submit"), documentId, revision }),
  /** `hash` is of the version the delegation was shown, so consent is to that text and no other. */
  z.strictObject({ type: z.literal("sign"), documentId, version, hash: z.string().regex(/^[0-9a-f]{64}$/) }),
  z.strictObject({ type: z.literal("decline"), documentId, version }),
  z.strictObject({ type: z.literal("revoke"), documentId, version }),
  z.strictObject({ type: z.literal("withdraw"), documentId, revision }),
  /** The one reply to a question the Board put to this delegation. */
  z.strictObject({ type: z.literal("clarify"), clarificationId: id, answer: z.string().trim().min(1).max(MAX_TEXT) }),
  z.strictObject({ type: z.literal("share"), reportId: id, delegationIds: delegations.min(1) }),
]);
export type DelegateCommand = z.input<typeof DelegateCommand>;

export const BoardCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("publish"), documentId, version, audience: z.enum(["public", "all"]), locationIds: several.default([]) }),
  z.strictObject({ type: z.literal("respond"), documentId, fromName: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(MAX_TEXT) }),
  z.strictObject({ type: z.literal("terminate"), documentId, reason: z.string().trim().min(1).max(2000) }),
  z.strictObject({
    type: z.literal("record.save"),
    kind: z.enum(["diplomatic", "external_actor"]),
    entityId: id.optional(),
    data: z.unknown(),
    disclosure: z.unknown(),
  }),
  z.strictObject({ type: z.literal("record.retire"), entityId: id }),
]);
export type BoardCommand = z.output<typeof BoardCommand>;

export type Named = { id: string; name: string };
export type Signature = { delegationId: number; name: string; at: number; hash: string; withdrawn: boolean };
export type VersionView = Content & {
  number: number;
  savedAt: number;
  sealed: boolean;
  hash: string;
  /** False if what is stored no longer matches what a signatory consented to. */
  intact: boolean;
  files: Named[];
  parties: string[];
  signatures: Signature[];
  declined: string[];
  complete: boolean;
};
export type DocumentEvent = { type: string; version: number; by: string; reason: string; at: number };
export type Response_ = { id: string; fromName: string; body: string; at: number };
export type DocumentView = {
  id: string;
  type: DocumentType;
  authorId: number;
  author: string;
  mine: boolean;
  status: "draft" | "open" | "submitted" | "withdrawn" | "terminated";
  revision: number;
  submittedVersion: number | null;
  createdAt: number;
  submittedAt: number | null;
  /** Oldest first. A delegation that did not write the document gets only the fixed versions that name it. */
  versions: VersionView[];
  events: DocumentEvent[];
  responses: Response_[];
  /** What this viewer may do now with the last version shown. */
  may: { sign: boolean; decline: boolean; revoke: boolean };
};

export type SharedReport = { id: string; from: string; to: string; title: string; data: Record<string, unknown>; at: number };

export type DelegateDesk = {
  available: boolean;
  me: number;
  open: Partial<Record<DocumentType | "intelligence_sharing", boolean>>;
  documents: DocumentView[];
  delegations: { id: number; name: string }[];
  actors: Named[];
  places: Named[];
  reports: Named[];
  shared: SharedReport[];
  received: SharedReport[];
  /** Questions the Board has put about this delegation's own submissions. */
  clarifications: (Clarification & { title: string })[];
  /** Outcomes the Board has released on documents this delegation wrote or joined, oldest first. */
  outcomes: ReleasedOutcome[];
};

export type BoardRecord = { id: string; kind: "diplomatic" | "external_actor"; data: Record<string, unknown>; disclosure: unknown[] };
export type BoardDesk = {
  instanceId: number | null;
  documents: (DocumentView & { releases: { entityId: string; version: number; live: boolean }[] })[];
  records: BoardRecord[];
  delegations: { id: number; name: string }[];
  places: Named[];
  shares: SharedReport[];
};
