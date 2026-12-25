import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Content, DelegateCommand, DocumentType } from "@/lib/crisis/documents";
import { plainText, RichText } from "@/lib/crisis/richtext";
import { delegateAttachment, listAttachments } from "@/server/crisis/attachments";
import { commitChangeset, createChangeset, putChange } from "@/server/crisis/changes";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { boardCommand, boardDesk } from "@/server/crisis/diplomacy";
import { delegateCommand, delegateDesk, uploadDelegateFile, type Author } from "@/server/crisis/documents";
import { activate, channelsOf, control } from "@/server/crisis/instance";
import { cabinetView, projectorView } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { crisisInstance } from "@/server/db/crisis-schema";
import { auditEvent, delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { isPublicRequestAllowed } from "@/server/ingress";

const chair = { id: 1, name: "Demo Chair" };
const PDF = new TextEncoder().encode("%PDF-1.7\nsynthetic\n%%EOF");
const words = (text: string): RichText => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

let folder: string;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "secretariat-"));
  process.env.DOCUMENTS_PATH = folder;
});
afterAll(() => {
  delete process.env.DOCUMENTS_PATH;
  rmSync(folder, { recursive: true, force: true });
});

describe("crisis documents and diplomacy", () => {
  let db: Db;
  let instanceId: number;
  let a: Author, b: Author, c: Author;

  const channel = (name: "delegate_access" | "directive" | "communique" | "press_release" | "signature" | "intelligence_sharing") =>
    control(db, chair, { type: "channel.open", instanceId, expectedRevision: db.select().from(crisisInstance).get()!.revision, channel: name });
  const close = (name: "directive" | "signature" | "delegate_access") => control(db, chair, { type: "channel.close", instanceId, channel: name });

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    seedDemo(db);
    const scenarioId = createDevScenario(db);
    [, , a, b, c] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all() as unknown as [Author, Author, Author, Author, Author];
    instanceId = activate(db, chair, { scenarioId, mode: "live", simulationStart: 0 });
    for (const name of ["delegate_access", "directive", "communique", "press_release", "signature", "intelligence_sharing"] as const) channel(name);
    expect(channelsOf(db, instanceId).every((x) => x.open)).toBe(true);
  });

  const run = (who: Author, command: DelegateCommand) => delegateCommand(db, who, command);
  const desk = (who: Author) => delegateDesk(db, who);
  const docOf = (who: Author, id: string) => desk(who).documents.find((d) => d.id === id);
  const draft = (who: Author, documentType: DocumentType, part: Partial<Content> = {}) => {
    const documentId = run(who, { type: "create", documentType }).documentId!;
    save(who, documentId, part);
    return documentId;
  };
  const content = (part: Partial<Content> = {}): Content => ({ title: "A title", body: words("Invented words."), attribution: "attributed", pseudonym: "", partyIds: [], actorIds: [], addressee: "", locationIds: [], attachmentIds: [], ...part });
  const save = (who: Author, documentId: string, part: Partial<Content> = {}) => run(who, { type: "save", documentId, revision: docOf(who, documentId)!.revision, content: content(part) });
  const act = (who: Author, type: "open" | "submit" | "withdraw", documentId: string) => run(who, { type, documentId, revision: docOf(who, documentId)!.revision });
  const sign = (who: Author, documentId: string) => {
    const v = docOf(who, documentId)!.versions.at(-1)!;
    return run(who, { type: "sign", documentId, version: v.number, hash: v.hash });
  };
  const published = () => projectorView(db).items.filter((i) => i.kind === "publication" && i.title === "A title");
  const publish = (documentId: string, version = 1, locationIds: string[] = []) => boardCommand(db, chair, instanceId, { type: "publish", documentId, version, audience: "public", locationIds });

  it("accepts only the closed rich-text format", () => {
    expect(RichText.safeParse({ type: "doc", content: [{ type: "image", src: "x" }] }).success).toBe(false);
    expect(RichText.safeParse({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "a", marks: [{ type: "link" }] }] }] }).success).toBe(false);
    const list = RichText.parse({ type: "doc", content: [{ type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] }] });
    expect(plainText(list)).toBe("1. one");
  });

  it("keeps a draft to its author and shows the Board only what is submitted", () => {
    const id = draft(a, "directive");
    expect(docOf(b, id)).toBeUndefined();
    expect(boardDesk(db).documents).toHaveLength(0);
    expect(() => run(b, { type: "save", documentId: id, revision: 2, content: content() })).toThrow("does not exist");
    expect(() => run(b, { type: "submit", documentId: id, revision: 2 })).toThrow("does not exist");
    expect(() => run(b, { type: "withdraw", documentId: id, revision: 2 })).toThrow("does not exist");
    act(a, "submit", id);
    expect(boardDesk(db).documents.map((d) => [d.id, d.author])).toEqual([[id, a.name]]);
    expect(docOf(b, id)).toBeUndefined();
    expect(cabinetView(db, b.id).items.some((i) => i.title === "A title")).toBe(false);
  });

  it("enforces the channel, delegate access and suspension inside the action", () => {
    const id = draft(a, "directive");
    close("directive");
    expect(() => act(a, "submit", id)).toThrow("closed");
    save(a, id, { title: "Still drafting" });
    channel("directive");
    control(db, chair, { type: "suspend", instanceId });
    expect(() => act(a, "submit", id)).toThrow("suspended");
    control(db, chair, { type: "resume", instanceId, expectedRevision: db.select().from(crisisInstance).get()!.revision });
    const revision = docOf(a, id)!.revision;
    close("delegate_access");
    expect(() => run(a, { type: "submit", documentId: id, revision })).toThrow("closed delegate access");
    expect(() => run(a, { type: "create", documentType: "directive" })).toThrow("closed delegate access");
    expect(desk(a).available).toBe(false);
    expect(desk(a).documents).toEqual([]);
  });

  it("refuses a stale save and keeps submitted versions unchanged through revision", () => {
    const id = draft(a, "directive");
    const stale = docOf(a, id)!.revision;
    save(a, id, { title: "Second" });
    expect(() => run(a, { type: "save", documentId: id, revision: stale, content: content() })).toThrow("changed before");
    act(a, "submit", id);
    expect(() => act(a, "submit", id)).toThrow("already been submitted");
    // Saving the same text must not start a new version.
    save(a, id, { title: "Second" });
    expect(docOf(a, id)!.versions).toHaveLength(1);
    save(a, id, { title: "Third" });
    expect(docOf(a, id)!.versions.map((v) => [v.number, v.title, v.sealed])).toEqual([
      [1, "Second", true],
      [2, "Third", false],
    ]);
    expect(boardDesk(db).documents[0]!.versions.map((v) => v.title)).toEqual(["Second"]);
    act(a, "submit", id);
    expect(boardDesk(db).documents[0]!.submittedVersion).toBe(2);
    expect(() => db.$client.prepare("update crisis_document_version set title = 'x' where number = 1").run()).toThrow("sealed");
    expect(() => db.$client.prepare("delete from crisis_document_version").run()).toThrow();
    act(a, "withdraw", id);
    expect(() => save(a, id)).toThrow("withdrawn");
  });

  it("needs every joint signatory to confirm the exact text", () => {
    const id = draft(a, "directive", { partyIds: [b.id, c.id] });
    expect(() => act(a, "submit", id)).toThrow("confirm this text first");
    expect(docOf(b, id)).toBeUndefined();
    act(a, "open", id);
    expect(boardDesk(db).documents).toHaveLength(0);
    expect(() => run(b, { type: "sign", documentId: id, version: 1, hash: "0".repeat(64) })).toThrow("not what is on record");
    sign(b, id);
    expect(() => sign(b, id)).toThrow("already signed");
    expect(() => act(a, "submit", id)).toThrow("Every joint signatory");
    sign(c, id);
    // A change to the text lapses every consent already given.
    save(a, id, { partyIds: [b.id, c.id], title: "Altered" });
    const old = docOf(b, id)!.versions.at(-1)!;
    expect(old.title).toBe("A title");
    expect(() => run(b, { type: "sign", documentId: id, version: 1, hash: old.hash })).toThrow("changed since");
    expect(() => act(a, "submit", id)).toThrow("confirm this text first");
    act(a, "open", id);
    sign(b, id);
    sign(c, id);
    run(c, { type: "revoke", documentId: id, version: 2 });
    expect(() => act(a, "submit", id)).toThrow("Every joint signatory");
    expect(() => sign(c, id)).toThrow("withdrew your consent");
    expect(() => db.$client.prepare("delete from crisis_signature").run()).toThrow("not removed");
    expect(() => db.$client.prepare("update crisis_signature set delegation_id = 1").run()).toThrow("not changed");
  });

  it("does not let an uninvited delegation see or sign", () => {
    const id = draft(a, "agreement", { partyIds: [b.id] });
    act(a, "open", id);
    expect(docOf(c, id)).toBeUndefined();
    const v = docOf(b, id)!.versions[0]!;
    expect(() => run(c, { type: "sign", documentId: id, version: 1, hash: v.hash })).toThrow("does not exist");
    expect(() => run(c, { type: "decline", documentId: id, version: 1 })).toThrow("does not exist");
    close("signature");
    expect(() => sign(b, id)).toThrow("closed");
  });

  it("records agreement signatures, withdrawal and termination without changing the world", () => {
    const revision = () => db.select().from(crisisInstance).get()!.worldRevision;
    const before = revision();
    const id = draft(a, "agreement", { partyIds: [b.id] });
    act(a, "open", id);
    expect(docOf(a, id)!.status).toBe("submitted");
    sign(b, id);
    expect(docOf(a, id)!.versions[0]!).toMatchObject({ complete: true, intact: true });
    expect(() => act(a, "withdraw", id)).toThrow("has signed");
    run(b, { type: "revoke", documentId: id, version: 1 });
    expect(docOf(a, id)!.versions[0]!.complete).toBe(false);
    expect(docOf(a, id)!.versions[0]!.signatures).toHaveLength(2);
    boardCommand(db, chair, instanceId, { type: "terminate", documentId: id, reason: "Superseded" });
    expect(docOf(b, id)!.status).toBe("terminated");
    expect(() => save(a, id)).toThrow("terminated");
    expect(() => db.$client.prepare("delete from crisis_document_event").run()).toThrow("append-only");
    expect(revision()).toBe(before);
  });

  it("detects stored text that no longer matches what was signed", () => {
    const id = draft(a, "agreement", { partyIds: [b.id] });
    act(a, "open", id);
    // Tampering that gets past the triggers is still visible.
    db.$client.exec("drop trigger crisis_version_sealed");
    db.$client.prepare("update crisis_document_version set title = 'Forged'").run();
    expect(docOf(b, id)!.versions[0]!.intact).toBe(false);
  });

  for (const attribution of ["anonymous", "pseudonymous"] as const)
    it(`publishes a ${attribution} release with nothing that names the author`, () => {
      const file = uploadDelegateFile(db, a, { name: "Author-notes.pdf", data: PDF });
      const id = draft(a, "press_release", { attribution, pseudonym: attribution === "pseudonymous" ? "A Concerned Observer" : "", attachmentIds: [file.id] });
      act(a, "submit", id);
      expect(published()).toHaveLength(0);
      expect(JSON.stringify(cabinetView(db, b.id))).not.toContain("A title");
      publish(id);
      const byline = attribution === "anonymous" ? "Anonymous" : "A Concerned Observer";
      expect(published().map((p) => p.data!.byline)).toEqual([byline]);
      // Nothing any reader is sent leads back to the submission; the publication itself names no delegation.
      for (const payload of [projectorView(db), cabinetView(db, b.id), desk(b)]) {
        const text = JSON.stringify(payload);
        expect(text).not.toContain(id);
        expect(text).not.toContain(file.id);
        expect(text).not.toContain("Author-notes");
      }
      for (const secret of [id, file.id, a.name, `"delegationId":${a.id}`]) expect(JSON.stringify(published())).not.toContain(secret);
      expect(delegateAttachment(db, b.id, file.id)).toBeNull();
      expect(db.$client.prepare("select delegation_id as d from crisis_entity where id in (select entity_id from crisis_release)").all()).toEqual([{ d: null }]);
      expect(db.$client.prepare("select delegation_id as d from crisis_revision where entity_id in (select entity_id from crisis_release)").all()).toEqual([{ d: null }]);
      // The Board still knows.
      const board = boardDesk(db).documents[0]!;
      expect(board.author).toBe(a.name);
      expect(board.releases).toHaveLength(1);
    });

  it("names the signatories of an attributed release and refuses one whose consent was withdrawn", () => {
    const id = draft(a, "press_release", { partyIds: [b.id] });
    act(a, "open", id);
    sign(b, id);
    act(a, "submit", id);
    run(b, { type: "revoke", documentId: id, version: 1 });
    expect(() => publish(id)).toThrow("withdrawn consent");
    const solo = draft(c, "press_release");
    act(c, "submit", solo);
    publish(solo);
    expect(published()[0]!.data!.byline).toBe(c.name);
  });

  it("refuses a pseudonym that names a delegation", () => {
    for (const pseudonym of [a.name, `Friends of ${b.name}`]) {
      const id = draft(a, "press_release", { attribution: "pseudonymous", pseudonym });
      expect(() => act(a, "submit", id)).toThrow("may not name a delegation");
    }
  });

  it("limits files and places to what the delegation holds", () => {
    const theirs = uploadDelegateFile(db, b, { name: "b.pdf", data: PDF });
    expect(() => draft(a, "directive", { attachmentIds: [theirs.id] })).toThrow("your delegation uploaded");
    expect(() => draft(a, "directive", { locationIds: ["00000000-0000-4000-8000-000000000000"] })).toThrow("not one you have been shown");
    expect(() => uploadDelegateFile(db, a, { name: "x.exe", data: new Uint8Array([1, 2, 3]) })).toThrow("PDF, PNG or JPEG");
    expect(delegateAttachment(db, a.id, theirs.id)).toBeNull();
    expect(delegateAttachment(db, b.id, theirs.id)).not.toBeNull();
    // Never offered to the Board for attaching to a report.
    expect(listAttachments(db, instanceId)).toEqual([]);
    const id = draft(b, "directive", { partyIds: [c.id], attachmentIds: [theirs.id] });
    expect(delegateAttachment(db, c.id, theirs.id)).toBeNull();
    act(b, "open", id);
    expect(delegateAttachment(db, c.id, theirs.id)).not.toBeNull();
    expect(delegateAttachment(db, a.id, theirs.id)).toBeNull();
  });

  it("keeps communiqués to the directory and replies to their signatories", () => {
    boardCommand(db, chair, instanceId, { type: "record.save", kind: "external_actor", data: { name: "Invented Agency", category: "international_organisation", boardNote: "HIDDEN" }, disclosure: [{ audience: "all", delegations: [], level: "full" }] });
    boardCommand(db, chair, instanceId, { type: "record.save", kind: "external_actor", data: { name: "Unreleased", category: "media" }, disclosure: [] });
    expect(desk(a).actors.map((x) => x.name)).toEqual(["Invented Agency"]);
    expect(JSON.stringify(cabinetView(db, a.id))).not.toContain("HIDDEN");
    const hidden = boardDesk(db).records.find((r) => r.data.name === "Unreleased")!.id;
    expect(() => draft(a, "communique", { actorIds: [hidden] })).toThrow("not in your directory");
    const id = draft(a, "communique", { actorIds: [desk(a).actors[0]!.id] });
    expect(() => boardCommand(db, chair, instanceId, { type: "respond", documentId: id, fromName: "x", body: "y" })).toThrow("not been submitted");
    act(a, "submit", id);
    boardCommand(db, chair, instanceId, { type: "respond", documentId: id, fromName: "Invented Agency", body: "Received." });
    expect(docOf(a, id)!.responses.map((r) => r.body)).toEqual(["Received."]);
    expect(docOf(b, id)).toBeUndefined();
    expect(() => publish(id)).toThrow("Only a press release");
  });

  it("shares only a report held in full, as a copy, with the chosen delegation", () => {
    const set = createChangeset(db, chair, instanceId, { title: "Report", basis: "preparation" });
    const report = putChange(db, chair, instanceId, set, 1, {
      op: "create",
      kind: "intelligence",
      data: { title: "Held", source: "S", reportedAt: 0, confidence: "low", verification: "unverified", body: "Invented.", boardNote: "PLANTED", misleading: true },
      disclosure: [{ audience: "selected", delegations: [a.id], level: "full" }],
    });
    commitChangeset(db, chair, instanceId, set, 2);
    expect(() => run(b, { type: "share", reportId: report, delegationIds: [c.id] })).toThrow("not one you hold");
    run(a, { type: "share", reportId: report, delegationIds: [b.id] });
    run(a, { type: "share", reportId: report, delegationIds: [b.id] });
    expect(desk(b).received.map((r) => [r.title, r.from])).toEqual([["Held", a.name]]);
    expect(desk(c).received).toEqual([]);
    expect(JSON.stringify(desk(b))).not.toMatch(/PLANTED|misleading|boardNote/);
    // Receiving a copy is not holding the record.
    expect(() => run(b, { type: "share", reportId: report, delegationIds: [c.id] })).toThrow("not one you hold");
    expect(() => db.$client.prepare("delete from crisis_intel_share").run()).toThrow();
  });

  it("audits delegate actions without the text of the document", () => {
    const id = draft(a, "directive", { body: words("CONFIDENTIAL-PLAN") });
    act(a, "submit", id);
    const rows = db.select().from(auditEvent).where(eq(auditEvent.actorKind, "delegate")).all();
    expect(rows.map((r) => r.action)).toContain("crisis.document_submitted");
    expect(JSON.stringify(rows)).not.toContain("CONFIDENTIAL-PLAN");
  });

  it("opens only the delegate endpoints to the public listener", () => {
    expect(isPublicRequestAllowed("GET", "/api/delegate/crisis/documents")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/delegate/crisis/documents")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/delegate/crisis/files")).toBe(true);
    for (const path of ["/api/eb/crisis/documents", "/crisis/submissions", "/crisis/diplomacy"]) expect(isPublicRequestAllowed("GET", path)).toBe(false);
  });
});
