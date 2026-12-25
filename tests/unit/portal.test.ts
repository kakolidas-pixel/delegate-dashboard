import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import jsQR from "jsqr";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { captureTarget, tokens, type AmendmentSubmission } from "@/lib/amendment";
import { qrPath, validPortalUrl } from "@/lib/qr";
import { loginDelegate } from "@/server/auth/login";
import { resolveSession } from "@/server/auth/sessions";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { amendment, auditEvent, delegation, document } from "@/server/db/schema";
import { seedDemo, type DemoCredentials } from "@/server/db/seed";
import { runWorker } from "@/server/documents/queue";
import { claimNext, executeDocument, finishExtraction, getDocument, submitDocument } from "@/server/documents/service";
import { submitAmendment } from "@/server/portal/amendments";
import { boardLedger, executeAmendment, type AmendmentCommand } from "@/server/legislation/board";
import { executePortal, readControls, type PortalCommand } from "@/server/portal/controls";
import { MAX_SUBMISSIONS, portalState, resolutionView, submitDelegatePdf, type Delegate } from "@/server/portal/delegate";
import { execute, getSnapshot } from "@/server/proceedings";
import { DRAFT, textPdf } from "../fixtures/pdf";

const chair = { id: 1, name: "Chair" };
const pdf = textPdf(DRAFT);
const asFile = (data: Uint8Array = pdf, name = "draft.pdf") => ({ name, type: "application/pdf", data });
/** A different file with the same readable draft. */
const variant = (n: number) => textPdf([DRAFT[0]!, [...DRAFT[1]!, `Annex ${n}`]]);

let dir: string;
let pages: Awaited<ReturnType<typeof runWorker>>;
let db: Db;
let demo: DemoCredentials;
let aldmere: Delegate;
let basmora: Delegate;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "secretariat-portal-"));
  process.env.DOCUMENTS_PATH = dir;
  writeFileSync(join(dir, "input.pdf"), pdf);
  pages = await runWorker(join(dir, "input.pdf"));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const delegate = (code: string): Delegate => {
  const d = db.select().from(delegation).where(eq(delegation.code, code)).get()!;
  return { id: d.id, name: d.name, fullName: d.fullName, code: d.code };
};
beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  demo = seedDemo(db);
  aldmere = delegate("ALD");
  basmora = delegate("BAS");
});

const run = (command: Parameters<typeof execute>[3]) => execute(db, chair, getSnapshot(db).revision, command);
const open = (control: Extract<PortalCommand, { type: "control" }>["control"], value = true) =>
  executePortal(db, chair, { type: "control", control, open: value, expectedRevision: readControls(db).revision });
function lobbying() {
  run({ type: "session.open" });
  run({ type: "stage.move", to: "roll_call" });
  for (const d of getSnapshot(db).delegations) run({ type: "attendance.mark", delegationId: d.id, status: "present" });
  run({ type: "stage.move", to: "opening_speeches" });
  run({ type: "stage.move", to: "floor" });
  run({ type: "stage.move", to: "lobbying" });
}
function verifiedResolution() {
  const id = submitDocument(db, chair, asFile(), 1);
  claimNext(db);
  finishExtraction(db, id, pages);
  executeDocument(db, chair, id, { type: "approve", confirmed: true, expectedRevision: getDocument(db, id).revision });
  return id;
}
const clauseAt = (id: number, n: number) => getDocument(db, id).versions.at(-1)!.content.operative[n]!;
let key = 0;
const proposal = (documentId: number, change: Partial<AmendmentSubmission> = {}): AmendmentSubmission => ({
  requestKey: `00000000-0000-4000-8000-${String(++key).padStart(12, "0")}`,
  documentId,
  baseVersion: 1,
  operation: "replace",
  clauseId: clauseAt(documentId, 3).id,
  range: null,
  position: null,
  proposedText: "Decides to close the matter.",
  justification: "The committee should conclude.",
  ...change,
});
const board = (command: AmendmentCommand, now?: number) => executeAmendment(db, chair, command, now);
const NOW = 1_800_000_000_000;
function windowOpen() {
  lobbying();
  const id = verifiedResolution();
  open("portal");
  open("amendments");
  board({ type: "window.open", documentId: id, minutes: 10 }, NOW);
  return id;
}

describe("credentials", () => {
  const codeOf = (code: string) => demo.delegations.find((d) => d.code === code)!.accessCode;

  it("regeneration ends the old code and every session opened with it", () => {
    const old = loginDelegate(db, codeOf("ALD"))!;
    const [issued] = executePortal(db, chair, { type: "issue", delegationId: aldmere.id });
    expect(issued!.accessCode).not.toBe(codeOf("ALD"));
    expect(resolveSession(db, "delegate", old)).toBeNull();
    expect(loginDelegate(db, codeOf("ALD"))).toBeNull();
    expect(resolveSession(db, "delegate", loginDelegate(db, issued!.accessCode)!)?.id).toBe(aldmere.id);
    // Never stored or written to the record in the clear.
    expect(JSON.stringify([db.select().from(delegation).all(), db.select().from(auditEvent).all()])).not.toContain(issued!.accessCode);
  });

  it("revocation takes effect on the next request and leaves others alone", () => {
    const mine = loginDelegate(db, codeOf("ALD"))!;
    const theirs = loginDelegate(db, codeOf("BAS"))!;
    executePortal(db, chair, { type: "revoke", delegationId: aldmere.id });
    expect(resolveSession(db, "delegate", mine)).toBeNull();
    expect(loginDelegate(db, codeOf("ALD"))).toBeNull();
    expect(resolveSession(db, "delegate", theirs)).not.toBeNull();
    expect(executePortal(db, chair, { type: "issue_missing" }).map((c) => c.code)).toEqual(["ALD"]);
  });

  it("a delegation removed from the roster cannot sign in or stay signed in", () => {
    const token = loginDelegate(db, codeOf("ALD"))!;
    run({ type: "roster.remove", delegationId: aldmere.id });
    expect(resolveSession(db, "delegate", token)).toBeNull();
    expect(loginDelegate(db, codeOf("ALD"))).toBeNull();
    expect(() => executePortal(db, chair, { type: "issue", delegationId: aldmere.id })).toThrow("not on the roster");
  });
});

describe("access controls", () => {
  it("start closed, are independent, and refuse a stale opening but never a stale closing", () => {
    expect(readControls(db)).toMatchObject({ portal: false, submissions: false, amendments: false, ballot: false, chits: false });
    open("ballot");
    expect(readControls(db)).toMatchObject({ portal: false, ballot: true, chits: false });
    expect(() => executePortal(db, chair, { type: "control", control: "portal", open: true, expectedRevision: 0 })).toThrow("changed before");
    executePortal(db, chair, { type: "control", control: "ballot", open: false, expectedRevision: 0 });
    expect(readControls(db).ballot).toBe(false);
  });

  it("send nothing but the delegation's own name while the portal is closed", () => {
    lobbying();
    verifiedResolution();
    const state = portalState(db, aldmere);
    expect(state).toMatchObject({ open: false, resolutions: [], receipts: [] });
    expect(() => resolutionView(db, aldmere, 1)).toThrow("closed");
    expect(() => submitDelegatePdf(db, aldmere, asFile(variant(1)))).toThrow("closed");
  });
});

describe("PDF submissions", () => {
  it("need the portal, the submissions switch and a lobbying period", () => {
    open("portal");
    expect(() => submitDelegatePdf(db, aldmere, asFile())).toThrow("not opened PDF submissions");
    open("submissions");
    expect(() => submitDelegatePdf(db, aldmere, asFile())).toThrow("only during lobbying");
    lobbying();
    const receipt = submitDelegatePdf(db, aldmere, asFile());
    expect(receipt).toMatchObject({ reference: "DISEC/A/1", status: "Received. Waiting to be read", step: 1 });
    const row = db.select().from(document).get()!;
    expect(row).toMatchObject({ submittedBy: aldmere.id, uploadedBy: null });
    expect(getDocument(db, row.id).submittedBy).toBe("Aldmere");
    run({ type: "stage.move", to: "floor" });
    expect(() => submitDelegatePdf(db, aldmere, asFile(variant(1)))).toThrow("only during lobbying");
  });

  it("treat a repeated request as one submission, even after lobbying ends", () => {
    lobbying();
    open("portal");
    open("submissions");
    const first = submitDelegatePdf(db, aldmere, asFile());
    run({ type: "stage.move", to: "floor" });
    expect(submitDelegatePdf(db, aldmere, asFile())).toEqual(first);
    expect(db.select().from(document).all()).toHaveLength(1);
  });

  it("do not reveal where another delegation's file is, or its receipt", () => {
    lobbying();
    open("portal");
    open("submissions");
    submitDelegatePdf(db, aldmere, asFile());
    expect(() => submitDelegatePdf(db, basmora, asFile())).toThrow(/^This exact file has already been submitted\. Speak to the Board\.$/);
    expect(portalState(db, basmora).receipts).toEqual([]);
  });

  it("are limited per delegation and checked as the Board's are", () => {
    lobbying();
    open("portal");
    open("submissions");
    expect(() => submitDelegatePdf(db, aldmere, asFile(Buffer.from("not a pdf")))).toThrow("does not begin as a PDF");
    for (let n = 0; n < MAX_SUBMISSIONS; n++) submitDelegatePdf(db, aldmere, asFile(variant(n)));
    expect(() => submitDelegatePdf(db, aldmere, asFile(variant(99)))).toThrow("may have 5 drafts");
  });

  it("keep the original's submitter fixed", () => {
    lobbying();
    open("portal");
    open("submissions");
    submitDelegatePdf(db, aldmere, asFile());
    expect(() => db.update(document).set({ submittedBy: basmora.id }).run()).toThrow("immutable");
    expect(() => db.delete(document).run()).toThrow("never deleted");
  });
});

describe("unauthorised documents", () => {
  it("answer an unverified, withdrawn or missing document alike", () => {
    lobbying();
    open("portal");
    const unread = submitDocument(db, chair, asFile(variant(1)), 1);
    claimNext(db); // Being read, not yet verified.
    for (const id of [unread, 999]) expect(() => resolutionView(db, aldmere, id)).toThrow("not available");
    expect(portalState(db, aldmere).resolutions).toEqual([]);
    const id = verifiedResolution();
    expect(resolutionView(db, aldmere, id).title).toBe("Transparency of dual-use satellites");
    executeDocument(db, chair, id, { type: "withdraw", reason: "Withdrawn by submitter", expectedRevision: getDocument(db, id).revision });
    expect(() => resolutionView(db, aldmere, id)).toThrow("not available");
  });

  it("carry no places on the original, warnings or record", () => {
    lobbying();
    open("portal");
    const sent = JSON.stringify(resolutionView(db, aldmere, verifiedResolution()));
    for (const private_ of ["source", "warnings", "history", "storageKey", "Chair"]) expect(sent).not.toContain(`"${private_}`);
  });
});

describe("amendment window", () => {
  it("is one per resolution and closes by the server's clock", () => {
    const id = windowOpen();
    expect(() => board({ type: "window.open", documentId: id, minutes: 5 }, NOW)).toThrow("already has its window");
    const deadline = NOW + 10 * 60_000;
    submitAmendment(db, aldmere, proposal(id), deadline - 1);
    expect(() => submitAmendment(db, basmora, proposal(id), deadline)).toThrow("has closed");
    expect(resolutionView(db, aldmere, id, deadline).submission.open).toBe(false);
  });

  it("can be extended, closed early and reopened by the Board", () => {
    const id = windowOpen();
    const revision = () => boardLedger(db, NOW).resolutions[0]!.window!.revision;
    board({ type: "window.extend", documentId: id, minutes: 5, expectedRevision: revision() }, NOW);
    expect(boardLedger(db, NOW).resolutions[0]!.window!.deadline).toBe(NOW + 15 * 60_000);
    // A second press on the same screen state is refused, not added.
    expect(() => board({ type: "window.extend", documentId: id, minutes: 5, expectedRevision: 1 }, NOW)).toThrow("changed before");
    board({ type: "window.close", documentId: id, expectedRevision: revision() }, NOW + 1);
    expect(() => submitAmendment(db, aldmere, proposal(id), NOW + 2)).toThrow("has closed");
    const later = NOW + 60 * 60_000;
    board({ type: "window.extend", documentId: id, minutes: 2, expectedRevision: revision() }, later);
    expect(submitAmendment(db, aldmere, proposal(id), later + 1)).toBeGreaterThan(0);
  });

  it("is independent of the portal and amendment switches", () => {
    const id = windowOpen();
    open("amendments", false);
    expect(() => submitAmendment(db, aldmere, proposal(id), NOW)).toThrow("not opened amendment submissions");
    // The ledger stays readable.
    expect(resolutionView(db, aldmere, id, NOW).ledger).toEqual([]);
    open("amendments");
    open("portal", false);
    expect(() => submitAmendment(db, aldmere, proposal(id), NOW)).toThrow("closed");
  });

  it("gives a repeated request its first receipt, including after the deadline", () => {
    const id = windowOpen();
    const sent = proposal(id);
    const first = submitAmendment(db, aldmere, sent, NOW);
    expect(submitAmendment(db, aldmere, sent, NOW + 60 * 60_000)).toBe(first);
    // The same wording under a new key is still one proposal.
    expect(submitAmendment(db, aldmere, { ...sent, requestKey: proposal(id).requestKey }, NOW)).toBe(first);
    expect(db.select().from(amendment).all()).toHaveLength(1);
    // Another delegation's identical key and wording is its own proposal.
    expect(submitAmendment(db, basmora, sent, NOW)).not.toBe(first);
  });
});

describe("amendments", () => {
  it("record the original wording themselves and keep the submission unaltered", () => {
    const id = windowOpen();
    const text = clauseAt(id, 3).text;
    submitAmendment(db, aldmere, proposal(id, { operation: "delete", proposedText: "", range: { start: 0, end: 7 } }), NOW);
    const row = db.select().from(amendment).get()!;
    expect(row).toMatchObject({ originalText: text.slice(0, 7), baseVersion: 1, delegationId: aldmere.id, targetId: clauseAt(id, 3).id, targetPath: "Operative clause 4." });
    expect(row.submittedAt.getTime()).toBe(NOW);
    expect(() => db.update(amendment).set({ proposedText: "x" }).run()).toThrow("immutable");
    expect(() => db.delete(amendment).run()).toThrow("never deleted");
  });

  it("refuse a changed version, a wrong target and a missing part", () => {
    const id = windowOpen();
    expect(() => submitAmendment(db, aldmere, proposal(id, { baseVersion: 2 }), NOW)).toThrow("text changed");
    expect(() => submitAmendment(db, aldmere, proposal(id, { clauseId: "cl_aaaaaaaaaaaa" }), NOW)).toThrow("not in the verified text");
    expect(() => submitAmendment(db, aldmere, proposal(id, { range: { start: 0, end: 5000 } }), NOW)).toThrow("not in the clause");
    expect(() => submitAmendment(db, aldmere, proposal(id, { proposedText: "" }), NOW)).toThrow("proposed wording");
    expect(() => submitAmendment(db, aldmere, proposal(id, { operation: "insert" }), NOW)).toThrow("where the new clause goes");
  });

  it("show others only what the Board has admitted, in its order", () => {
    const id = windowOpen();
    const first = submitAmendment(db, aldmere, proposal(id, { justification: "Private until heard" }), NOW);
    const second = submitAmendment(db, basmora, proposal(id, { operation: "insert", position: "after", proposedText: "Calls for review." }), NOW);
    const seen = () => resolutionView(db, delegate("BEL"), id, NOW);
    expect(seen()).toMatchObject({ ledger: [], own: [] });
    expect(JSON.stringify(seen())).not.toContain("Calls for review.");

    board({ type: "admit", amendmentId: first, expectedRevision: 1 });
    board({ type: "admit", amendmentId: second, expectedRevision: 1 });
    board({ type: "move", amendmentId: second, by: -1, expectedRevision: 2 });
    expect(seen().ledger.map((a) => a.proposer)).toEqual(["Basmora", "Aldmere"]);
    expect(JSON.stringify(seen())).not.toContain("Private until heard");

    board({ type: "outcome", amendmentId: second, outcome: "rejected", expectedRevision: 3 });
    expect(seen().ledger[0]!.outcome).toBe("rejected");
    expect(() => board({ type: "decline", amendmentId: second, expectedRevision: 4 })).toThrow("published");
  });

  it("are never re-aimed: a changed clause makes them stale and inadmissible", () => {
    const id = windowOpen();
    const sent = submitAmendment(db, aldmere, proposal(id), NOW);
    const act = (command: object) => executeDocument(db, chair, id, { ...command, expectedRevision: getDocument(db, id).revision } as Parameters<typeof executeDocument>[3]);
    act({ type: "correct", reason: "Transcription slip" });
    const content = structuredClone(getDocument(db, id).content!);
    content.operative[3]!.text = "Decides to remain actively seized of the matter.";
    act({ type: "save", content });
    act({ type: "approve", confirmed: true });
    expect(resolutionView(db, aldmere, id, NOW).own[0]).toMatchObject({ stale: true, baseVersion: 1 });
    expect(() => board({ type: "admit", amendmentId: sent, expectedRevision: 1 })).toThrow("has changed");
  });

  it("choose words and punctuation as separate pieces", () => {
    expect(tokens("Invites states, without prejudice.").map((t) => t.text)).toEqual(["Invites", "states", ",", "without", "prejudice", "."]);
    const content = { preamble: [], operative: [{ id: "cl_aaaaaaaaaaaa", label: "1.", text: "States may act;", children: [] }] };
    expect(captureTarget(content, { operation: "replace", clauseId: "cl_aaaaaaaaaaaa", range: { start: 7, end: 10 }, position: null, proposedText: "shall" })).toMatchObject({ originalText: "may" });
  });
});

describe("portal address and QR code", () => {
  it("accepts only a plain web address of the portal", () => {
    expect(validPortalUrl("https://portal.example.test/delegate")).toBe("https://portal.example.test/delegate");
    for (const bad of ["", "portal.example.test/delegate", "javascript:alert(1)", "https://u:p@x.test/delegate", "https://x.test/delegate?code=1", "https://x.test/chamber"])
      expect(validPortalUrl(bad), bad).toBeNull();
  });

  it("decodes back to the address", () => {
    const url = "https://portal.example.test/delegate";
    const { path, size } = qrPath(url);
    const scale = 4;
    const side = size * scale;
    const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
    for (const [, x, y] of path.matchAll(/M(\d+) (\d+)/g))
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) pixels.fill(0, ((Number(y) * scale + dy) * side + Number(x) * scale + dx) * 4, ((Number(y) * scale + dy) * side + Number(x) * scale + dx) * 4 + 3);
    expect(jsQR(pixels, side, side)?.data).toBe(url);
  });
});

describe("upgrading an existing database", () => {
  it("keeps registered documents, their triggers and their references", () => {
    const folder = mkdtempSync(join(tmpdir(), "secretariat-upgrade-"));
    cpSync("drizzle", folder, { recursive: true });
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number }[] };
    writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 5) }));

    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    const old = drizzle(sqlite);
    migrate(old, { migrationsFolder: folder });
    sqlite.exec(`
      INSERT INTO committee (conference, name, abbreviation) VALUES ('C', 'N', 'A');
      INSERT INTO agenda (committee_id, code, title, position) VALUES (1, 'A', 'T', 1);
      INSERT INTO eb_user (username, display_name, password_hash) VALUES ('u', 'U', 'x');
      INSERT INTO document (committee_id, agenda_id, number, storage_key, original_name, size_bytes, sha256, uploaded_by, uploaded_at) VALUES (1, 1, 1, 'k', 'a.pdf', 1, 'h', 1, 1);
      INSERT INTO document_extraction (document_id, pages) VALUES (1, '[]');
    `);
    migrateDatabase(drizzle(sqlite) as unknown as Db);

    expect(sqlite.prepare("SELECT uploaded_by, submitted_by, original_name FROM document").get()).toEqual({ uploaded_by: 1, submitted_by: null, original_name: "a.pdf" });
    expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(() => sqlite.exec("UPDATE document SET sha256 = 'z'")).toThrow("immutable");
    expect(() => sqlite.exec("DELETE FROM document")).toThrow("never deleted");
    expect(() => sqlite.exec("INSERT INTO document_extraction (document_id, pages) VALUES (9, '[]')")).toThrow("FOREIGN KEY");
    sqlite.close();
    rmSync(folder, { recursive: true, force: true });
  });
});
