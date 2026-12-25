import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { layout, toText } from "@/lib/resolution/export";
import { editTree, walk } from "@/lib/resolution/tree";
import type { Resolution } from "@/lib/resolution/types";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { seedDemo } from "@/server/db/seed";
import { runWorker } from "@/server/documents/queue";
import { claimNext, DocumentError, executeDocument, finishExtraction, getDocument, originalFile, recoverInterrupted, submitDocument } from "@/server/documents/service";
import { pathOf, sha256Of, UploadRefused } from "@/server/documents/storage";
import { DisplayCommand, executeDisplay, getProgramme, readDisplayState } from "@/server/display";
import { execute, getSnapshot } from "@/server/proceedings";
import { DRAFT, textPdf } from "../fixtures/pdf";

const chair = { id: 1, name: "Chair" };
const vice = { id: 2, name: "Vice-Chair" };
const pdf = textPdf(DRAFT);
const file = (data: Uint8Array = pdf, name = "draft.pdf", type = "application/pdf") => ({ name, type, data });
let dir: string;
let db: Db;
let pages: Awaited<ReturnType<typeof runWorker>>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "secretariat-test-"));
  process.env.DOCUMENTS_PATH = dir;
  const input = join(dir, "input.pdf");
  writeFileSync(input, pdf);
  // The real child process, once.
  pages = await runWorker(input);
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
});

const run = (command: Parameters<typeof execute>[3]) => execute(db, chair, getSnapshot(db).revision, command);
function rollCall(absent: string[] = []) {
  run({ type: "session.open" });
  run({ type: "stage.move", to: "roll_call" });
  for (const d of getSnapshot(db).delegations) run({ type: "attendance.mark", delegationId: d.id, status: absent.includes(d.code) ? "absent" : "present" });
}
function submitted() {
  const id = submitDocument(db, chair, file(), 1);
  claimNext(db);
  finishExtraction(db, id, pages);
  return id;
}
const doc = (id: number) => getDocument(db, id);
type Command = Parameters<typeof executeDocument>[3];
type Loose = Command extends infer T ? (T extends unknown ? Omit<T, "expectedRevision"> : never) : never;
const act = (id: number, command: Loose, by = chair) => executeDocument(db, by, id, { ...command, expectedRevision: doc(id).revision } as Command);
const approve = (id: number, by = chair) => act(id, { type: "approve", confirmed: true }, by);
const save = (id: number, change: (r: Resolution) => Resolution | void) => {
  const content = structuredClone(doc(id).content!);
  act(id, { type: "save", content: change(content) ?? content });
};

describe("submission", () => {
  it("keeps the file byte for byte under a generated name, read only, with its checksum", () => {
    const id = submitDocument(db, chair, file(pdf, "../../evil name.pdf"), 1);
    const stored = originalFile(db, id);
    expect(stored.data.equals(pdf)).toBe(true);
    expect(stored.row.sha256).toBe(sha256Of(pdf));
    expect(stored.row.originalName).toBe("....evil name.pdf");
    expect(stored.row.storageKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(statSync(pathOf(stored.row.storageKey)).mode & 0o222).toBe(0);
  });

  it.each([
    ["a wrong type", file(pdf, "a.pdf", "text/html")],
    ["a wrong extension", file(pdf, "a.exe")],
    ["a false signature", file(Buffer.from("<html>%%EOF"))],
    ["a truncated file", file(pdf.subarray(0, 200))],
    ["an oversized file", file(Buffer.concat([Buffer.from("%PDF-1.4"), Buffer.alloc(16 * 1024 * 1024)]))],
  ])("refuses %s", (_, bad) => {
    expect(() => submitDocument(db, chair, bad, 1)).toThrow(UploadRefused);
  });

  it("refuses the same file twice", () => {
    submitDocument(db, chair, file(), 1);
    expect(() => submitDocument(db, chair, file(), 1)).toThrow(/already registered as DISEC\/A\/1/);
  });

  it("cannot have its original record altered or removed", () => {
    submitted();
    expect(() => db.$client.exec("UPDATE document SET sha256 = 'x'")).toThrow(/immutable/);
    expect(() => db.$client.exec("DELETE FROM document")).toThrow(/never deleted/);
    expect(() => db.$client.exec("UPDATE document_extraction SET pages = '[]'")).toThrow(/immutable/);
  });

  it("notices a file changed on disk, and will not serve or approve it", () => {
    rollCall();
    const id = submitted();
    const { storageKey } = originalFile(db, id).row;
    const bytes = readFileSync(pathOf(storageKey));
    chmodSync(pathOf(storageKey), 0o600);
    writeFileSync(pathOf(storageKey), Buffer.concat([bytes, Buffer.from("x")]));
    expect(() => originalFile(db, id)).toThrow(/altered/);
    expect(() => approve(id)).toThrow(/altered/);
  });
});

describe("extraction jobs", () => {
  it("reads in a separate process", () => {
    expect("pages" in pages && pages.pages).toHaveLength(2);
  });

  it("is stopped when it runs too long, and reports a file it cannot read", async () => {
    expect(await runWorker(join(dir, "input.pdf"), 1)).toEqual({ error: expect.stringContaining("too long") });
    const bad = join(dir, "bad.pdf");
    writeFileSync(bad, "%PDF-1.4\n%%EOF");
    expect(await runWorker(bad)).toEqual({ error: expect.any(String) });
  }, 60_000);

  it("records a failure, allows another attempt, and resumes after a restart", () => {
    const id = submitDocument(db, chair, file(), 1);
    claimNext(db);
    recoverInterrupted(db);
    expect(doc(id).status).toBe("queued");
    claimNext(db);
    finishExtraction(db, id, { error: "The PDF is damaged." });
    expect(doc(id)).toMatchObject({ status: "failed", error: "The PDF is damaged.", content: null });
    act(id, { type: "retry" });
    expect(doc(id).status).toBe("queued");
  });
});

describe("verification", () => {
  it("lets either member approve, and records the roll call it was checked against", () => {
    rollCall(["ZEN", "WES", "VEL"]);
    const id = submitted();
    approve(id, vice);
    const approved = doc(id);
    expect(approved.status).toBe("approved");
    expect(approved.versions[0]).toMatchObject({ number: 1, approvedBy: "Vice-Chair", signatories: { present: 39, needed: 13 } });
  });

  it("needs a roll call, and one third of those present, not counting absentees", () => {
    const id = submitted();
    expect(() => approve(id)).toThrow(/No roll call/);
    rollCall(["BEL"]);
    // 13 of the 14 are present; 41 present needs 14.
    expect(() => approve(id)).toThrow(/13 count and 14 are needed/);
    expect(doc(id).validation!.signatories.excluded).toEqual([{ text: "Belcarra", reason: "not present" }]);
  });

  it("uses the latest roll call, not the one at submission", () => {
    const id = submitted();
    rollCall(["BEL"]);
    expect(() => approve(id)).toThrow(DocumentError);
    run({ type: "attendance.mark", delegationId: getSnapshot(db).delegations.find((d) => d.code === "BEL")!.id, status: "present" });
    approve(id);
    expect(doc(id).status).toBe("approved");
  });

  it("never counts the main submitter, and refuses duplicate identities", () => {
    rollCall();
    const id = submitted();
    save(id, (r) => {
      r.signatories[0] = { ...r.mainSubmitters[0]! };
    });
    expect(() => approve(id)).toThrow(/13 count and 14/);
    save(id, (r) => {
      r.coSubmitters.push({ ...r.mainSubmitters[0]! });
      r.signatories.push({ ...r.signatories[1]! });
    });
    const messages = doc(id).validation!.problems.map((p) => p.message).join(" ");
    expect(messages).toContain("both main submitter and co-submitter");
    expect(messages).toContain("listed twice");
  });

  it("records each correction with what it replaced", () => {
    const id = submitted();
    save(id, (r) => {
      r.title = "A corrected title";
      r.operative[0]!.text = "Invites Member States to notify.";
    });
    const entry = doc(id).history.find((h) => h.action === "document.corrected")!;
    expect(entry.actor).toBe("Chair");
    expect(entry.detail!.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ what: "Title", from: "Transparency of dual-use satellites", to: "A corrected title" }),
        expect.objectContaining({ what: "1. text", to: "Invites Member States to notify." }),
      ]),
    );
  });

  it("refuses a stale screen, and source places that were never read", () => {
    const id = submitted();
    const content = structuredClone(doc(id).content!);
    content.operative[0]!.source = [{ page: 1, x: 0, y: 0, w: 1, h: 1 }];
    act(id, { type: "save", content: { ...content, title: "Changed" } });
    expect(doc(id).content!.operative[0]!.source).toEqual([]);
    expect(() => executeDocument(db, vice, id, { type: "save", expectedRevision: 1, content })).toThrow(/changed before/);
  });

  it("allows no edit once verified except through a recorded correction, keeping every version", () => {
    rollCall();
    const id = submitted();
    approve(id);
    expect(() => save(id, (r) => void (r.title = "Quietly changed"))).toThrow(/Open a correction/);
    act(id, { type: "correct", reason: "Title mistyped" });
    expect(() => approve(id)).toThrow(/Nothing has changed/);
    save(id, (r) => void (r.title = "Corrected"));
    // Attendance collapsing afterwards does not reopen a threshold already met.
    run({ type: "attendance.mark", delegationId: getSnapshot(db).delegations[3]!.id, status: "absent" });
    approve(id, vice);
    const after = doc(id);
    expect(after.versions.map((v) => [v.number, v.content.title, v.note])).toEqual([
      [1, "Transparency of dual-use satellites", null],
      [2, "Corrected", "Title mistyped"],
    ]);
    expect(walk(after.versions[1]!.content).map((p) => p.clause.id)).toEqual(walk(after.versions[0]!.content).map((p) => p.clause.id));
    expect(() => db.$client.exec("UPDATE document_version SET content = '{}'")).toThrow(/immutable/);
    expect(() => db.$client.exec("DELETE FROM document_version")).toThrow(/immutable/);
  });

  it("leaves the committee revision alone", () => {
    const before = getSnapshot(db).revision;
    submitted();
    expect(getSnapshot(db).revision).toBe(before);
  });
});

describe("editing the tree", () => {
  it("keeps identifiers through moves, splits and merges", () => {
    const id = submitted();
    let r = doc(id).content!;
    const [one, two] = r.operative.map((c) => c.id);
    r = editTree(r, { type: "indent", id: two! });
    expect(r.operative[0]!.children.map((c) => c.id)).toEqual([two]);
    r = editTree(r, { type: "outdent", id: two! });
    r = editTree(r, { type: "up", id: two! });
    expect(r.operative.slice(0, 2).map((c) => c.id)).toEqual([two, one]);
    r = editTree(r, { type: "split", id: one!, at: 21 });
    expect(r.operative[1]).toMatchObject({ id: one, text: "Invites Member States" });
    expect(r.operative[2]!.id).not.toBe(one);
    r = editTree(r, { type: "merge", id: r.operative[2]!.id });
    expect(r.operative[1]!.text).toBe("Invites Member States to notify the Register of any commercial satellite capable of military use;");
  });
});

describe("export and the wall", () => {
  const take = (scene: string, params: Record<string, unknown>) =>
    executeDisplay(db, chair, DisplayCommand.parse({ type: "take", expectedRevision: readDisplayState(db).revision, request: { scene, params } }));
  const content = () => getProgramme(db).scene.content;

  it("writes the verified text in order with its numbering", () => {
    const id = submitted();
    const text = toText(layout(doc(id).content!, () => undefined));
    expect(text).toContain("Main submitter: Aldmere");
    expect(text).toContain("        (i) armed forces;");
  });

  it("puts only a verified draft on the wall, and highlights only verified places", () => {
    rollCall();
    const id = submitted();
    expect(() => take("original_pdf", { documentId: id })).toThrow(/nothing/);
    approve(id);
    take("original_pdf", { documentId: id, marks: [{ page: 1, x: 0, y: 0, w: 1, h: 1 }] });
    expect(content()).toMatchObject({ kind: "original_pdf", src: `/api/documents/${id}/file`, documentId: "DISEC/A/1", marks: [] });
    const clause = doc(id).content!.operative[2]!;
    executeDisplay(db, chair, { type: "highlight", documentId: id, clauseId: clause.id });
    expect(content()).toMatchObject({ page: 1, marks: clause.source });
    executeDisplay(db, chair, { type: "view", documentId: id, page: 2, fit: "width", zoom: 2, x: 0.5, y: 0.2 });
    expect(content()).toMatchObject({ page: 2, zoom: 2, marks: [] });
    act(id, { type: "withdraw", reason: "Submitted in error" });
    expect(content().kind).toBe("opening");
  });
});
