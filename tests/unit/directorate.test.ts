/** The Directorate's frame: stage, preferences, presence, health, search, inspection, archive, and two chairs at once. */
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BACKUP_STALE_MS, DirectorateCommand } from "@/lib/crisis/directorate";
import { nationNamed } from "@/lib/crisis/nations";
import { PublicationCommand } from "@/lib/crisis/publication";
import type { RichText } from "@/lib/crisis/richtext";
import { WORKSPACES, workspaceAt } from "@/lib/crisis/sections";
import { adjudicate, adjudicationDesk } from "@/server/crisis/adjudication";
import { archive } from "@/server/crisis/archive";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { directorateStatus, preferencesOf, savePreferences, seated, setStage, takeSeat } from "@/server/crisis/directorate";
import { delegateCommand, delegateDesk, type Author } from "@/server/crisis/documents";
import { edit, EditorCommand, editorPage } from "@/server/crisis/editor";
import { backupHealth, runBackup } from "@/server/crisis/health";
import { inspect } from "@/server/crisis/inspect";
import { activate, control } from "@/server/crisis/instance";
import { publicationCommand, publicationDesk } from "@/server/crisis/publication";
import { search } from "@/server/crisis/search";
import { projectorView } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { crisisEntity, crisisInstance } from "@/server/db/crisis-schema";
import { auditEvent, delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { executeDisplay } from "@/server/display";
import { isPublicRequestAllowed } from "@/server/ingress";

const chair = { id: 1, name: "Demo Chair" };
const second = { id: 2, name: "Demo Vice-Chair" };
const words = (text: string): RichText => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

let db: Db;
let instanceId: number;
let author: Author;
let folder: string;

const instance = () => db.select().from(crisisInstance).get()!;
const status = (who = chair) => directorateStatus(db, who, Date.now(), folder);
const open = (channel: "delegate_access" | "directive") => control(db, chair, { type: "channel.open", instanceId, expectedRevision: instance().revision, channel });
const profileOwner = () => db.select().from(crisisEntity).where(and(eq(crisisEntity.kind, "national_profile"), eq(crisisEntity.delegationId, author.id), isNull(crisisEntity.retiredAt))).all()[0]!;
function submit(title: string, body = "Invented words.") {
  const documentId = delegateCommand(db, author, { type: "create", documentType: "directive" }).documentId!;
  const revision = () => delegateDesk(db, author).documents.find((d) => d.id === documentId)!.revision;
  delegateCommand(db, author, { type: "save", documentId, revision: revision(), content: { title, body: words(body), attribution: "attributed", pseudonym: "", partyIds: [], actorIds: [], addressee: "", locationIds: [], attachmentIds: [] } });
  delegateCommand(db, author, { type: "submit", documentId, revision: revision() });
  return documentId;
}
const editor = (command: object, actor = chair) => edit(db, actor, EditorCommand.parse({ instanceId, ...command }));
const draftOf = (id: string) => editorPage(db, { draft: id }).drafts.find((d) => d.id === id)!;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "directorate-"));
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  const scenarioId = createDevScenario(db);
  instanceId = activate(db, chair, { scenarioId, mode: "live", simulationStart: 0 });
  const owner = db.select().from(crisisEntity).where(eq(crisisEntity.kind, "formation")).all()[0]!.delegationId!;
  author = db.select().from(delegation).where(eq(delegation.id, owner)).get()!;
  open("delegate_access");
  open("directive");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("the frame", () => {
  it("reports the crisis, channels, projector and assistance as they are", () => {
    const s = status();
    expect(s.instance).toMatchObject({ id: instanceId, status: "active", rehearsal: false });
    expect(s.instance!.channels.filter((c) => c.open).map((c) => c.channel)).toEqual(["delegate_access", "directive"]);
    expect(s.projector.blank).toBe(false);
    executeDisplay(db, chair, { type: "blank" });
    expect(status().projector.blank).toBe(true);
    expect(s.ai.state).toBe("unknown");
  });

  it("counts what is waiting, and follows it through a file", () => {
    const id = submit("Move the fleet");
    expect(status().attention).toMatchObject({ uncollated: 1, undecided: 0 });
    adjudicate(db, chair, instanceId, { type: "case.create", title: "Fleet", documentIds: [id] });
    expect(status().attention).toMatchObject({ uncollated: 0, undecided: 1 });
  });

  it("lets either chair mark the stage and refuses a mark made against an old one", () => {
    setStage(db, chair, instanceId, "collation", 0);
    expect(() => setStage(db, second, instanceId, "negotiation", 0)).toThrow("changed before your action");
    expect(status(second).stage).toMatchObject({ stage: "collation", setBy: chair.name, revision: 1 });
    setStage(db, second, instanceId, "negotiation", 1);
    expect(status().stage!.stage).toBe("negotiation");
    // A marker only: the channels are untouched.
    expect(status().instance!.channels.find((c) => c.channel === "directive")!.open).toBe(true);
    expect(db.select().from(auditEvent).all().filter((e) => e.action === "crisis.stage_set")).toHaveLength(2);
  });

  it("keeps each chair's arrangement apart, and keeps what a patch leaves out", () => {
    savePreferences(db, chair.id, { layout: "map", mapShare: 60 });
    savePreferences(db, chair.id, { lastWorkspace: "archive" });
    savePreferences(db, second.id, { layout: "workspace" });
    expect(preferencesOf(db, chair.id)).toMatchObject({ layout: "map", mapShare: 60, lastWorkspace: "archive" });
    expect(preferencesOf(db, second.id)).toMatchObject({ layout: "workspace", mapShare: 52 });
    expect(DirectorateCommand.safeParse({ type: "prefs.save", prefs: { mapShare: 99 } }).success).toBe(false);
    // As the route sends it: parsing a patch must not reset the other choices.
    const parsed = DirectorateCommand.parse({ type: "prefs.save", prefs: { shortcuts: false } });
    if (parsed.type === "prefs.save") savePreferences(db, chair.id, parsed.prefs);
    expect(preferencesOf(db, chair.id)).toMatchObject({ layout: "map", mapShare: 60, shortcuts: false });
  });

  it("shows where the other chair is, and forgets them", () => {
    takeSeat(chair, "Archive", 1000);
    takeSeat(second, "Adjudication", 2000);
    expect(seated(3000).map((s) => s.workspace)).toEqual(["Archive", "Adjudication"]);
    expect(seated(60_000)).toEqual([]);
  });
});

describe("two chairs at once", () => {
  it("never refuses a suspension as stale, and refuses a stale resumption", () => {
    const seen = instance().revision;
    open("delegate_access");
    control(db, second, { type: "suspend", instanceId });
    expect(status().instance!.status).toBe("suspended");
    expect(() => control(db, chair, { type: "resume", instanceId, expectedRevision: seen })).toThrow("changed before your action");
  });

  it("refuses the second publication of a draft already changed by the other", () => {
    const draft = editor({ type: "draft.create", title: "Shared", basis: "preparation" }).draft!;
    const seen = draftOf(draft).revision;
    const place = { name: "Harbor", geometry: { type: "Point", coordinates: [1, 1] }, level: "local", layer: "military", note: "" };
    editor({ type: "draft.put", draftId: draft, expectedRevision: seen, change: { op: "create", kind: "geo_feature", data: place, disclosure: [] } });
    expect(() => editor({ type: "draft.publish", draftId: draft, expectedRevision: seen }, second)).toThrow();
    expect(draftOf(draft).changes).toHaveLength(1);
  });
});

describe("health", () => {
  it("says there is no backup until there is one, then when it has aged", () => {
    expect(backupHealth(folder).state).toBe("none");
    const file = join(folder, "old.db");
    writeFileSync(file, "x");
    const then = (Date.now() - BACKUP_STALE_MS - 1000) / 1000;
    utimesSync(file, then, then);
    expect(backupHealth(folder).state).toBe("stale");
  });

  it("writes a checked copy that opens on its own, and records it", async () => {
    const name = await runBackup(db, chair, folder);
    const copy = new Database(join(folder, name), { readonly: true });
    expect(copy.pragma("quick_check", { simple: true })).toBe("ok");
    expect(copy.prepare("select count(*) from crisis_instance").pluck().get()).toBe(1);
    copy.close();
    expect(status().health.backup.state).toBe("current");
    expect(status().health.database).toMatchObject({ ok: true, integrity: true });
    expect(db.select().from(auditEvent).all().some((e) => e.action === "system.backup")).toBe(true);
  });
});

describe("search and inspection", () => {
  it("finds nations, records, submissions and files, and never an unsubmitted draft", () => {
    const filed = submit("Blockade order", "Close the strait of Zyxx.");
    adjudicate(db, chair, instanceId, { type: "case.create", title: "Blockade file", documentIds: [filed] });
    const draft = delegateCommand(db, author, { type: "create", documentType: "directive" }).documentId!;
    delegateCommand(db, author, { type: "save", documentId: draft, revision: 1, content: { title: "Blockade secret draft", body: words("x"), attribution: "attributed", pseudonym: "", partyIds: [], actorIds: [], addressee: "", locationIds: [], attachmentIds: [] } });
    expect(search(db, "blockade").map((h) => [h.type, h.title])).toEqual([["case", "Blockade file"], ["document", "Blockade order"]]);
    expect(search(db, "zyxx").map((h) => h.id)).toEqual([filed]);
    expect(search(db, author.name).some((h) => h.type === "nation")).toBe(true);
    expect(search(db, "test formation")[0]).toMatchObject({ type: "record" });
    expect(search(db, "a")).toEqual([]);
  });

  it("connects a nation, its records, its submissions and its case file", () => {
    const filed = submit("Blockade order");
    const caseId = adjudicate(db, chair, instanceId, { type: "case.create", title: "Blockade file", documentIds: [filed] }).caseId!;
    const nation = inspect(db, { type: "nation", id: String(author.id) });
    const link = (label: string) => nation.groups.find((g) => g.label === label)!.links;
    expect(link("Submissions").map((l) => l.id)).toEqual([filed]);
    const formation = link("Forces and equipment").find((l) => l.title === "Test Formation")!;
    const record = inspect(db, { type: "record", id: formation.id });
    expect(record.locate).not.toBeNull();
    expect(record.groups.find((g) => g.label === "Connected records")!.links.length).toBeGreaterThan(0);
    const document = inspect(db, { type: "document", id: filed });
    expect(document.groups.find((g) => g.label === "Case file")!.links[0]!.id).toBe(caseId);
    expect(inspect(db, { type: "case", id: caseId }).workspace!.href).toBe(`/crisis/adjudication?open=${caseId}`);
  });

  it("shows an audience only what it is sent, and no working matter", () => {
    const filed = submit("Blockade order");
    const viewer = { kind: "public" } as const;
    const nation = inspect(db, { type: "nation", id: String(author.id) }, viewer);
    expect(nation.restricted).toBe(true);
    expect(JSON.stringify(nation)).not.toContain("Synthetic briefing");
    expect(JSON.stringify(nation)).not.toContain("Blockade");
    expect(() => inspect(db, { type: "record", id: profileOwner().id }, viewer)).toThrow("no longer exists");
    expect(() => inspect(db, { type: "document", id: filed }, viewer)).toThrow("no longer exists");
    // Its owner sees its own profile.
    expect(JSON.stringify(inspect(db, { type: "nation", id: String(author.id) }, { kind: "delegation", id: author.id }))).toContain("Synthetic briefing");
  });
});

describe("a whole turn of the crisis", () => {
  it("runs from a submission to a publication, then corrects it from the archive without erasing", () => {
    const filed = submit("Open a relief corridor");
    const caseId = adjudicate(db, chair, instanceId, { type: "case.create", title: "Relief", documentIds: [filed] }).caseId!;
    control(db, second, { type: "channel.close", instanceId, channel: "directive" });
    const file = () => adjudicationDesk(db, chair).cases.find((c) => c.id === caseId)!;
    adjudicate(db, second, instanceId, { type: "case.decide", caseId, expectedRevision: file().revision, outcome: "executed", progress: "completed", account: "The corridor opened.", acknowledged: false });

    const run = (command: object) => publicationCommand(db, chair, instanceId, PublicationCommand.parse(command));
    const packageId = run({ type: "package.create", title: "Update two" }).packageId!;
    const pack = () => publicationDesk(db)!.packages.find((p) => p.id === packageId)!;
    run({ type: "item.save", packageId, expectedRevision: pack().revision, kind: "publication", data: { title: "Corridor opens", body: "Aid moves.", byline: "", locationIds: [], relatedIds: [], category: "bulletin" }, disclosure: [{ audience: "public", delegations: [], level: "full" }] });
    expect(projectorView(db).items.map((i) => i.title)).not.toContain("Corridor opens");
    run({ type: "package.publish", packageId, expectedRevision: pack().revision, fingerprint: pack().validation!.fingerprint, acknowledged: pack().validation!.warnings });
    expect(projectorView(db).items.map((i) => i.title)).toContain("Corridor opens");

    const published = archive(db, { q: "corridor opens" }).revisions[0]!;
    // A later change, then the earlier state is restored as a new revision.
    const change = editor({ type: "draft.create", title: "Reword", basis: "preparation" }).draft!;
    editor({ type: "draft.put", draftId: change, expectedRevision: draftOf(change).revision, change: { op: "update", entityId: published.entityId, kind: "publication", data: { ...published.data, title: "Corridor shuts" }, disclosure: [{ audience: "public", delegations: [], level: "full" }] } });
    editor({ type: "draft.publish", draftId: change, expectedRevision: draftOf(change).revision });
    const fix = editor({ type: "draft.create", title: "Correction", basis: "correction", reason: "Worded in error." }).draft!;
    editor({ type: "draft.restore", draftId: fix, expectedRevision: draftOf(fix).revision, entityId: published.entityId, revision: published.revision });
    editor({ type: "draft.publish", draftId: fix, expectedRevision: draftOf(fix).revision });

    const history = archive(db).revisions.filter((r) => r.entityId === published.entityId);
    expect(history.map((r) => [r.revision, r.title])).toEqual([[3, "Corridor opens"], [2, "Corridor shuts"], [1, "Corridor opens"]]);
    expect(history[0]).toMatchObject({ basis: "correction", reason: "Worded in error." });
    expect(archive(db, { before: history[0]!.worldRevision }).revisions.every((r) => r.worldRevision < history[0]!.worldRevision)).toBe(true);
    expect(status().recent.length).toBeGreaterThan(0);
  });
});

describe("boundaries and navigation", () => {
  it("is unreachable from the public listener", () => {
    for (const path of ["/crisis/archive", "/crisis/broadcast", "/api/eb/crisis/directorate", "/api/eb/crisis/directorate/search", "/api/eb/crisis/directorate/record", "/api/eb/crisis/directorate/archive"])
      expect(isPublicRequestAllowed("GET", path), path).toBe(false);
    expect(isPublicRequestAllowed("POST", "/api/eb/crisis/directorate")).toBe(false);
  });

  it("gives every workspace its own address and key, and no key twice", () => {
    expect(new Set(WORKSPACES.map((w) => w.key)).size).toBe(WORKSPACES.length);
    // g starts the sequence, v changes the layout.
    expect(WORKSPACES.some((w) => ["g", "v", "/", "?"].includes(w.key))).toBe(false);
    expect(workspaceAt("/crisis").slug).toBe("");
    expect(workspaceAt("/crisis/archive").slug).toBe("archive");
  });

  it("matches a country on the map to a delegation, and guesses nothing", () => {
    const roster = [{ name: "United States" }, { name: "Côte d’Ivoire" }, { name: "Niger" }];
    expect(nationNamed("United States of America", roster)).toBe(roster[0]);
    expect(nationNamed("Cote d'Ivoire", roster)).toBe(roster[1]);
    expect(nationNamed("Nigeria", roster)).toBeNull();
  });
});
