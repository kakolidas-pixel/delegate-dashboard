/**
 * Everything a signed-in delegation may see or send. Each function takes the
 * delegation from its session, never from the request, and checks what the
 * Board has open before doing anything.
 */
import { stripClause } from "../../lib/amendment";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { PortalState, Receipt, ResolutionView } from "../../lib/portal";
import { INTERNET_POLICIES } from "../../lib/display/scenes";
import type { Resolution } from "../../lib/resolution/types";
import type { Db } from "../db/client";
import { delegation, document } from "../db/schema";
import { readDisplayState } from "../display";
import { submitDocument } from "../documents/service";
import { sha256Of, UploadRefused } from "../documents/storage";
import { currentSitting } from "../proceedings";
import { delegateBallot } from "../voting/ballot";
import { inOrder, listOf, submissionRefusal, verified, viewOf, windowOf } from "./amendments";
import { PortalError, readControls } from "./controls";

export type Delegate = { id: number; name: string; fullName: string; code: string };
export const MAX_SUBMISSIONS = 5;

const STATUS = {
  queued: "Received. Waiting to be read",
  processing: "Received. Being read",
  review: "With the Board for verification",
  approved: "Verified by the Board",
  correcting: "Verified by the Board",
  failed: "Could not be read. Speak to the Board",
  withdrawn: "Withdrawn by the Board",
} as const;
const STEP = { queued: 1, processing: 1, review: 2, approved: 3, correcting: 3, failed: 0, withdrawn: 0 } as const;

/** Why a PDF would be refused now, or null. */
export function uploadRefusal(db: Pick<Db, "select">): string | null {
  const controls = readControls(db);
  if (!controls.portal) return "The Delegate Portal is closed.";
  if (!controls.submissions) return "The Board has not opened PDF submissions.";
  if (!currentSitting(db).lobbying) return "Drafts are accepted only during lobbying.";
  return null;
}

function receipts(db: Db, delegationId: number) {
  const agendas = currentSitting(db).codes;
  return db
    .select()
    .from(document)
    .where(eq(document.submittedBy, delegationId))
    .orderBy(asc(document.id))
    .all()
    .map((row) => {
      const content = row.draft ? (JSON.parse(row.draft) as Resolution) : null;
      // The title is the delegation's own until the Board has verified one.
      return Receipt.parse({
        reference: `${agendas.committee}/${agendas.byId.get(row.agendaId)}/${row.number}`,
        fileName: row.originalName,
        sizeBytes: row.sizeBytes,
        sha256: row.sha256,
        receivedAt: row.uploadedAt.getTime(),
        status: STATUS[row.status],
        title: row.status === "approved" || row.status === "correcting" ? (content?.title ?? "") : "",
        documentId: row.id,
        step: STEP[row.status],
      });
    });
}

export function portalState(db: Db, who: Delegate, now = Date.now()): PortalState {
  const controls = readControls(db);
  const me = { code: who.code, name: who.name, fullName: who.fullName };
  const internet = INTERNET_POLICIES[readDisplayState(db).internetPolicy];
  if (!controls.portal)
    return PortalState.parse({ now, delegation: me, open: false, internet, upload: { open: false, reason: "" }, amendmentsOpen: false, ballotOpen: false, ballot: null, chitsOpen: false, receipts: [], resolutions: [] });
  const refusal = uploadRefusal(db);
  const documents = db.select().from(document).where(inArray(document.status, ["approved", "correcting"])).orderBy(asc(document.agendaId), asc(document.number)).all();
  return PortalState.parse({
    now,
    delegation: me,
    open: true,
    internet,
    upload: { open: !refusal, reason: refusal ?? "" },
    amendmentsOpen: controls.amendments,
    ballotOpen: controls.ballot,
    ballot: controls.ballot ? delegateBallot(db, who.id) : null,
    chitsOpen: controls.chits,
    receipts: receipts(db, who.id),
    resolutions: documents.map((row) => {
      const doc = verified(db, row.id)!;
      const refusal = submissionRefusal(db, doc.id, now);
      return { id: doc.id, reference: doc.reference, title: doc.resolution.title, agenda: doc.agenda, version: doc.version, window: windowOf(db, doc.id, now),
        submission: { open: !refusal, reason: refusal ?? "" },
        mine: listOf(db, doc.id).filter((a) => a.delegationId === who.id).length,
      };
    }),
  });
}

export function resolutionView(db: Db, who: Delegate, documentId: number, now = Date.now()): ResolutionView {
  if (!readControls(db).portal) throw new PortalError("The Delegate Portal is closed.", 403);
  return db.transaction((tx) => {
    const doc = verified(tx, documentId);
    // Unverified and nonexistent documents answer alike.
    if (!doc) throw new PortalError("That resolution is not available.", 404);
    const roster = new Map(tx.select().from(delegation).all().map((d) => [d.id, d.name]));
    const names = (parties: Resolution["signatories"]) => parties.map((p) => (p.delegationId && roster.get(p.delegationId)) || p.text);
    const rows = listOf(tx, doc.id);
    const refusal = submissionRefusal(tx, doc.id, now);
    const { resolution, content } = doc;
    return ResolutionView.parse({
      now,
      id: doc.id,
      reference: doc.reference,
      title: resolution.title,
      version: doc.version,
      committee: resolution.committee,
      agendaTopic: resolution.agendaTopic,
      issuingBody: resolution.issuingBody,
      mainSubmitters: names(resolution.mainSubmitters),
      coSubmitters: names(resolution.coSubmitters),
      signatories: names(resolution.signatories),
      ...content,
      registered: doc.amended ? { preamble: doc.baseline.preamble.map(stripClause), operative: doc.baseline.operative.map(stripClause) } : null,
      disposition: doc.state?.scrappedAt ? "scrapped" : (doc.state?.disposition ?? (doc.state?.finalisedAt ? "final" : "open")),
      window: windowOf(tx, doc.id, now),
      submission: { open: !refusal, reason: refusal ?? "" },
      ledger: inOrder(rows).map((a) => ({ ...viewOf(a, doc, rows), proposer: roster.get(a.delegationId)! })),
      own: rows.filter((a) => a.delegationId === who.id).map((a) => ({ ...viewOf(a, doc, rows), justification: a.justification, submittedAt: a.submittedAt.getTime(), status: a.status })),
    });
  });
}

/** A delegation's draft, into the same registry and the same checks as the Board's. */
export function submitDelegatePdf(db: Db, who: Delegate, file: { name: string; type: string; data: Uint8Array }, now = new Date()): Receipt {
  if (!readControls(db).portal) throw new PortalError("The Delegate Portal is closed.", 403);
  const receiptFor = (sha256: string) => receipts(db, who.id).filter((r) => r.sha256 === sha256).at(-1)!;
  // The same file sent again gets the same receipt, even once lobbying has ended.
  const checksum = sha256Of(file.data);
  const sent = db.select().from(document).where(and(eq(document.submittedBy, who.id), eq(document.sha256, checksum), ne(document.status, "withdrawn"))).get();
  if (sent) return receiptFor(checksum);

  const refusal = uploadRefusal(db);
  if (refusal) throw new PortalError(refusal, 403);
  const agendaId = currentSitting(db).agendaId!;
  const live = db.select().from(document).where(and(eq(document.submittedBy, who.id), eq(document.agendaId, agendaId), ne(document.status, "withdrawn"))).all();
  if (live.length >= MAX_SUBMISSIONS) throw new PortalError(`A delegation may have ${MAX_SUBMISSIONS} drafts registered on one agenda. Speak to the Board.`);
  try {
    submitDocument(db, { id: who.id, name: who.name, delegate: true }, file, agendaId, now);
  } catch (error) {
    if (error instanceof UploadRefused) throw new PortalError(error.message);
    throw error;
  }
  return receiptFor(checksum);
}
