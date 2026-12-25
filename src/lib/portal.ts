/**
 * What passes between the server and the delegate portal. Delegates receive only
 * what these schemas name; parsing strips anything else.
 */
import { z } from "zod";
import type { PublicClause } from "./amendment";

export const CONTROLS = {
  portal: "Delegate Portal",
  submissions: "PDF submissions",
  amendments: "Amendment submissions",
  ballot: "Ballots",
  chits: "Chits to the Board",
} as const;
export type Control = keyof typeof CONTROLS;

const clause: z.ZodType<PublicClause> = z.lazy(() => z.object({ id: z.string(), label: z.string(), text: z.string(), children: z.array(clause) }));
const amendmentFields = {
  id: z.number(),
  number: z.number(),
  operation: z.enum(["insert", "delete", "replace"]),
  summary: z.string(),
  originalText: z.string(),
  proposedText: z.string(),
  outcome: z.enum(["adopted", "rejected", "withdrawn"]).nullable(),
  /** The wording it refers to has changed since it was written. */
  stale: z.boolean(),
  baseVersion: z.number(),
  /** Consolidation, in a sentence; empty when there is none. */
  note: z.string(),
};
const window = z.object({ deadline: z.number(), open: z.boolean() }).nullable();

export const Receipt = z.object({ reference: z.string(), fileName: z.string(), sizeBytes: z.number(), sha256: z.string(), receivedAt: z.number(), status: z.string(), title: z.string(), documentId: z.number(), /** 1 received, 2 with the Board, 3 verified; 0 when it went no further. */
  step: z.number() });
export type Receipt = z.infer<typeof Receipt>;

export const PortalState = z.object({
  now: z.number(),
  delegation: z.object({ code: z.string(), name: z.string(), fullName: z.string() }),
  /** False: the Board has closed the portal, and nothing else is sent. */
  open: z.boolean(),
  internet: z.string(),
  upload: z.object({ open: z.boolean(), reason: z.string() }),
  amendmentsOpen: z.boolean(),
  ballotOpen: z.boolean(),
  /** The digital ballot this delegation may cast or has cast. Null if there is none for it. */
  ballot: z
    .object({
      voteId: z.number(),
      category: z.enum(["procedural", "amendment", "resolution"]),
      question: z.string(),
      majority: z.string(),
      needed: z.number(),
      eligible: z.number(),
      visibility: z.enum(["secret", "board", "public"]),
      mayAbstain: z.boolean(),
      cast: z.boolean(),
      /** Its own ballot, and not even that for a secret vote. */
      choice: z.enum(["for", "against", "abstain"]).nullable(),
    })
    .nullable(),
  chitsOpen: z.boolean(),
  receipts: z.array(Receipt),
  resolutions: z.array(z.object({ id: z.number(), reference: z.string(), title: z.string(), agenda: z.string(), version: z.number(), window,
    /** Whether an amendment sent now would be accepted, and if not why. */
    submission: z.object({ open: z.boolean(), reason: z.string() }),
    /** How many amendments this delegation has sent on it. */
    mine: z.number(),
  })),
});
export type PortalState = z.infer<typeof PortalState>;

export const ResolutionView = z.object({
  now: z.number(),
  id: z.number(),
  reference: z.string(),
  title: z.string(),
  version: z.number(),
  committee: z.string(),
  agendaTopic: z.string(),
  issuingBody: z.string(),
  mainSubmitters: z.array(z.string()),
  coSubmitters: z.array(z.string()),
  signatories: z.array(z.string()),
  /** The working text: the verified text with every adopted amendment applied. */
  preamble: z.array(clause),
  operative: z.array(clause),
  /** The verified text as registered, sent only once the two differ. */
  registered: z.object({ preamble: z.array(clause), operative: z.array(clause) }).nullable(),
  /** `final`: the Board has published the final text. `scrapped`: it will not be voted on. */
  disposition: z.enum(["open", "final", "scrapped", "adopted", "rejected", "withdrawn"]),
  window,
  /** Whether a proposal sent now would be accepted, and if not why. */
  submission: z.object({ open: z.boolean(), reason: z.string() }),
  /** Admitted proposals in order of consideration. */
  ledger: z.array(z.object({ ...amendmentFields, proposer: z.string() })),
  /** This delegation's own proposals, whatever became of them. */
  own: z.array(z.object({ ...amendmentFields, justification: z.string(), submittedAt: z.number(), status: z.enum(["submitted", "admitted", "declined"]) })),
});
export type ResolutionView = z.infer<typeof ResolutionView>;
