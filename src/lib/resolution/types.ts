/**
 * The structured form of a draft resolution. Identity and numbering are separate:
 * `id` is permanent and internal, `label` is whatever the document displays.
 */
import { z } from "zod";

/** A place on a page of the original PDF, as fractions of the page from its top left. */
export const Box = z.object({
  page: z.number().int().min(1),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});
export type Box = z.infer<typeof Box>;

export const CLAUSE_ID = /^cl_[a-z0-9]{12}$/;
export const newClauseId = () =>
  `cl_${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("")}`;

export type Clause = { id: string; label: string; text: string; source: Box[]; children: Clause[] };
export const Clause: z.ZodType<Clause> = z.lazy(() =>
  z.object({
    id: z.string().regex(CLAUSE_ID),
    label: z.string().max(20),
    text: z.string().max(8000),
    source: z.array(Box).max(400),
    children: z.array(Clause).max(100),
  }),
);

/** A named delegation as written, and the roster entry it was matched to. */
export const Party = z.object({ text: z.string().trim().min(1).max(200), delegationId: z.number().int().positive().nullable() });
export type Party = z.infer<typeof Party>;

export const Resolution = z.object({
  title: z.string().max(400),
  committee: z.string().max(200),
  agendaTopic: z.string().max(400),
  issuingBody: z.string().max(200),
  mainSubmitters: z.array(Party).max(10),
  coSubmitters: z.array(Party).max(100),
  signatories: z.array(Party).max(200),
  preamble: z.array(Clause).max(200),
  operative: z.array(Clause).max(200),
});
export type Resolution = z.infer<typeof Resolution>;

export const emptyResolution = (): Resolution => ({
  title: "",
  committee: "",
  agendaTopic: "",
  issuingBody: "",
  mainSubmitters: [],
  coSubmitters: [],
  signatories: [],
  preamble: [],
  operative: [],
});

export const PARTY_ROLES = { mainSubmitters: "Main submitter", coSubmitters: "Co-submitters", signatories: "Signatories" } as const;
export type PartyRole = keyof typeof PARTY_ROLES;
export const SECTIONS = { preamble: "Preambulatory clauses", operative: "Operative clauses" } as const;
export type SectionId = keyof typeof SECTIONS;

export type Warning = { code: string; message: string; page?: number; clauseId?: string };

/** One line of text as read from a page, with where it was. */
export type Line = { page: number; text: string; x: number; y: number; w: number; h: number; confidence?: number };
export type PageText = { number: number; width: number; height: number; method: "text" | "ocr" | "empty"; lines: Line[] };

export const DOCUMENT_STATUS = {
  queued: "Waiting to be read",
  processing: "Being read",
  review: "Awaiting verification",
  approved: "Verified",
  correcting: "Correction open",
  failed: "Could not be read",
  withdrawn: "Withdrawn",
} as const;
export type DocumentStatus = keyof typeof DOCUMENT_STATUS;
