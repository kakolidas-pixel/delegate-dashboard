/** Publication packages, the schedule and the feed: atomicity, confidentiality, timing, recovery, history. */
import { rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Content } from "@/lib/crisis/documents";
import { broadcastOf, feedOf, LATE_LIMIT_MS, PublicationCommand } from "@/lib/crisis/publication";
import type { RichText } from "@/lib/crisis/richtext";
import { commitChangeset, createChangeset, discardChangeset, putChange, revisionsOf } from "@/server/crisis/changes";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { delegateCommand, delegateDesk, type Author } from "@/server/crisis/documents";
import { activate, control } from "@/server/crisis/instance";
import { previewPackage, publicationCommand, publicationDesk } from "@/server/crisis/publication";
import { runSchedule } from "@/server/crisis/scheduler";
import { cabinetView, projectorView } from "@/server/crisis/view";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { crisisChangeset, crisisEntity, crisisInstance, crisisResponse, crisisSchedule } from "@/server/db/crisis-schema";
import { auditEvent, delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { isPublicRequestAllowed } from "@/server/ingress";

const chair = { id: 1, name: "Demo Chair" };
const second = { id: 2, name: "Demo Vice-Chair" };
const T0 = Date.UTC(2027, 0, 10, 12);
const HOUR = 3_600_000;
const everyone = [{ audience: "public", delegations: [], level: "full" }];
const only = (id: number) => [{ audience: "selected", delegations: [id], level: "full" }];

let db: Db;
let instanceId: number;
let a: Author, b: Author;

function world(path = ":memory:") {
  db = openDatabase(path);
  migrateDatabase(db);
  seedDemo(db);
  const scenarioId = createDevScenario(db);
  [, , a, b] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all() as unknown as [Author, Author, Author, Author];
  instanceId = activate(db, chair, { scenarioId, mode: "live", simulationStart: 0 }, T0);
  for (const channel of ["delegate_access", "communique"] as const) control(db, chair, { type: "channel.open", instanceId, expectedRevision: instance().revision, channel }, T0);
}
beforeEach(() => world());

const instance = () => db.select().from(crisisInstance).get()!;
const run = (command: object, now = T0, actor = chair) => publicationCommand(db, actor, instanceId, PublicationCommand.parse(command), now);
const desk = (now = T0) => publicationDesk(db, now)!;
const pack = (id: string, now = T0) => desk(now).packages.find((p) => p.id === id)!;
const event = (packageId: string) => desk().schedules.filter((s) => s.packageId === packageId).at(-1)!;
const at = (id: string, now = T0) => ({ packageId: id, expectedRevision: pack(id, now).revision });
const newPackage = (title = "Update one") => run({ type: "package.create", title }).packageId!;
const article = (title: string, extra: object = {}) => ({ title, body: `${title} body.`, byline: "", locationIds: [], relatedIds: [], category: "bulletin", ...extra });
const add = (packageId: string, data: object, disclosure: unknown = everyone, kind = "publication") => run({ type: "item.save", ...at(packageId), kind, data, disclosure });
function publish(id: string, now = T0) {
  const check = pack(id, now).validation!;
  return run({ type: "package.publish", ...at(id, now), fingerprint: check.fingerprint, acknowledged: check.warnings }, now);
}
const titles = (viewer: "public" | Author, now = T0) => (viewer === "public" ? projectorView(db, now).items : cabinetView(db, viewer.id, now).items).map((i) => i.title);
const counts = () => ({
  entities: db.select().from(crisisEntity).all().length,
  replies: db.select().from(crisisResponse).all().length,
  world: instance().worldRevision,
});
const draftWith = (title: string, data: object, kind = "geo_feature", now = T0) => {
  const draft = createChangeset(db, chair, instanceId, { title, basis: "preparation" }, now);
  const entityId = putChange(db, chair, instanceId, draft, 1, { kind: kind as "geo_feature", op: "create", data, disclosure: everyone });
  return { draft, entityId };
};
const place = (name: string) => ({ name, geometry: { type: "Point", coordinates: [5, 5] }, level: "local", layer: "military", note: "" });
const words = (text: string): RichText => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
function communique(who: Author) {
  const documentId = delegateCommand(db, who, { type: "create", documentType: "communique" }, T0).documentId!;
  const revision = () => delegateDesk(db, who, T0).documents.find((d) => d.id === documentId)!.revision;
  const content: Content = { title: "To the agency", body: words("Please advise."), attribution: "attributed", pseudonym: "", partyIds: [], actorIds: [], addressee: "An invented agency", locationIds: [], attachmentIds: [] };
  delegateCommand(db, who, { type: "save", documentId, revision: revision(), content }, T0);
  delegateCommand(db, who, { type: "submit", documentId, revision: revision() }, T0);
  return documentId;
}

describe("atomic publication", () => {
  it("publishes articles, drafts from elsewhere and replies together", () => {
    const id = newPackage();
    const map = draftWith("Map revision", place("New harbour"));
    run({ type: "draft.attach", ...at(id), draftId: map.draft });
    // The article pins a place which only exists once the attached draft has been applied.
    add(id, article("Harbour opened", { locationIds: [map.entityId] }));
    run({ type: "response.add", ...at(id), documentId: communique(a), fromName: "An invented agency", body: "Noted." });
    expect(titles("public")).not.toContain("Harbour opened");
    const before = counts();

    publish(id);
    expect(titles("public")).toEqual(expect.arrayContaining(["Harbour opened", "New harbour"]));
    expect(counts()).toEqual({ entities: before.entities + 2, replies: 1, world: before.world + 2 });
    expect(pack(id).status).toBe("published");
    expect(pack(id).published.map((p) => p.title).sort()).toEqual(["Harbour opened", "New harbour"]);
    expect(db.select().from(auditEvent).all().some((e) => e.action === "crisis.package_published")).toBe(true);
    expect(() => publish(id)).toThrow();
    expect(() => db.$client.prepare("update crisis_package set title = 'x'").run()).toThrow("not altered");
  });

  it("publishes nothing at all if any part fails", () => {
    const id = newPackage();
    const map = draftWith("Map revision", place("First"));
    run({ type: "draft.attach", ...at(id), draftId: map.draft });
    add(id, article("Would be told"));
    run({ type: "response.add", ...at(id), documentId: communique(a), fromName: "Agency", body: "Noted." });
    const before = counts();
    // A second draft whose object has moved on under it.
    const original = draftWith("Setup", place("Contested"));
    commitChangeset(db, chair, instanceId, original.draft, 2, T0);
    const stale = createChangeset(db, chair, instanceId, { title: "Stale", basis: "preparation" }, T0);
    putChange(db, chair, instanceId, stale, 1, { op: "update", entityId: original.entityId, kind: "geo_feature", data: place("Renamed by package") });
    const other = createChangeset(db, chair, instanceId, { title: "Other", basis: "preparation" }, T0);
    putChange(db, chair, instanceId, other, 1, { op: "update", entityId: original.entityId, kind: "geo_feature", data: place("Renamed first") });
    commitChangeset(db, chair, instanceId, other, 2, T0);
    run({ type: "draft.attach", ...at(id), draftId: stale });

    expect(pack(id).validation!.errors.join(" ")).toContain("changed since it was drafted");
    expect(() => publish(id)).toThrow("Nothing was published");
    expect(counts()).toEqual({ entities: before.entities + 1, replies: 0, world: before.world + 2 });
    expect(pack(id).status).toBe("draft");
    expect(db.select().from(crisisChangeset).where(eq(crisisChangeset.id, map.draft)).get()!.status).toBe("draft");
  });

  it("checking and previewing leave nothing behind", () => {
    const id = newPackage();
    add(id, article("Only a preview"));
    const before = counts();
    const audits = db.select().from(auditEvent).all().length;
    pack(id);
    const preview = previewPackage(db, instanceId, id, { kind: "public" }, T0);
    expect(preview.items.map((i) => [i.title, i.mark])).toEqual([["Only a preview", "new"]]);
    expect(counts()).toEqual(before);
    expect(db.select().from(auditEvent).all()).toHaveLength(audits);
  });

  it("refuses a package changed since it was read, and unread warnings", () => {
    const id = newPackage();
    add(id, article("Draft"), []);
    const check = pack(id).validation!;
    expect(check.warnings.join(" ")).toContain("only the Board");
    expect(() => run({ type: "package.publish", ...at(id), fingerprint: check.fingerprint, acknowledged: [] })).toThrow("Check these first");
    add(id, article("Added by the other chair"));
    expect(() => run({ type: "package.publish", ...at(id), fingerprint: check.fingerprint, acknowledged: check.warnings })).toThrow("changed since you read it");
    expect(() => run({ type: "package.rename", packageId: id, expectedRevision: 1, title: "x" })).toThrow("changed before your action");
  });

  it("composes, revises and takes out developments as well as articles", () => {
    const id = newPackage();
    add(id, { title: "Flooding", body: "Rising.", category: "humanitarian", locationIds: [] }, everyone, "development");
    const entityId = pack(id).items[0]!.entityId;
    run({ type: "item.save", ...at(id), entityId, kind: "development", data: { title: "Flooding worsens", category: "humanitarian" } });
    expect(pack(id).items).toMatchObject([{ op: "create", data: { title: "Flooding worsens" }, disclosure: everyone }]);
    run({ type: "item.remove", ...at(id), entityId });
    expect(pack(id).validation!.errors).toEqual(["The package is empty."]);
  });

  it("keeps a packaged draft from being published or discarded on its own", () => {
    const id = newPackage("Held");
    const map = draftWith("Map revision", place("Held place"));
    run({ type: "draft.attach", ...at(id), draftId: map.draft });
    expect(() => commitChangeset(db, chair, instanceId, map.draft, 2)).toThrow("publication package “Held”");
    expect(() => discardChangeset(db, chair, instanceId, map.draft, 2)).toThrow("publication package");
    expect(() => run({ type: "draft.attach", ...at(newPackage("Second")), draftId: map.draft })).toThrow("already in a package");
    run({ type: "package.discard", ...at(id) });
    commitChangeset(db, chair, instanceId, map.draft, 2);
    expect(titles("public")).toContain("Held place");
  });
});

describe("confidentiality", () => {
  it("gives each audience only its own, in preview and after publication", () => {
    const id = newPackage();
    add(id, article("For A alone", { category: "briefing", marquee: "Secret line", spotlight: true }), only(a.id));
    add(id, article("For all the world"));
    run({ type: "response.add", ...at(id), documentId: communique(a), fromName: "Agency", body: "Private answer." });
    const seen = (viewer: Author | null) => previewPackage(db, instanceId, id, viewer ? { kind: "delegation", id: viewer.id } : { kind: "public" }, T0);
    expect(seen(a).items.map((i) => i.title).sort()).toEqual(["For A alone", "For all the world"]);
    expect(seen(b).items.map((i) => i.title)).toEqual(["For all the world"]);
    expect(seen(a).replies).toHaveLength(1);
    expect(seen(b).replies).toHaveLength(0);
    expect(seen(null).replies).toHaveLength(0);
    expect(JSON.stringify(seen(null))).not.toMatch(/For A alone|Secret line|Private answer/);

    publish(id);
    expect(titles(a)).toContain("For A alone");
    expect(titles(b)).not.toContain("For A alone");
    expect(JSON.stringify(projectorView(db, T0))).not.toMatch(/For A alone|Secret line|Private answer/);
    expect(JSON.stringify(delegateDesk(db, b, T0))).not.toContain("Private answer");
    expect(broadcastOf(projectorView(db, T0).items)).toEqual({ marquee: [], spotlight: null });
  });

  it("refuses a public briefing and an unattributed national claim", () => {
    const id = newPackage();
    add(id, article("Leak", { category: "briefing" }));
    add(id, article("We claim", { category: "claim" }));
    const errors = pack(id).validation!.errors.join(" ");
    expect(errors).toContain("released to the public");
    expect(errors).toContain("needs a byline");
    expect(() => publish(id)).toThrow("Nothing was published");
  });

  it("warns of a pin some readers cannot see, and leaves it out for them", () => {
    const hidden = createChangeset(db, chair, instanceId, { title: "Hidden place", basis: "preparation" }, T0);
    const placeId = putChange(db, chair, instanceId, hidden, 1, { op: "create", kind: "geo_feature", data: place("Secret base"), disclosure: [] });
    commitChangeset(db, chair, instanceId, hidden, 2, T0);
    const id = newPackage();
    add(id, article("Rumour", { locationIds: [placeId] }));
    expect(pack(id).validation!.warnings.join(" ")).toContain("have not been shown");
    publish(id);
    expect(projectorView(db, T0).items.find((i) => i.title === "Rumour")!.data!.locationIds).toEqual([]);
  });

  it("is not reachable from the public listener", () => {
    expect(isPublicRequestAllowed("GET", "/api/eb/crisis/publications")).toBe(false);
    expect(isPublicRequestAllowed("POST", "/api/eb/crisis/publications")).toBe(false);
  });
});

describe("scheduling", () => {
  function scheduled(trigger: string, time: number | null, title = "Midnight update", condition = "") {
    const id = newPackage(title);
    add(id, article(title));
    run({ type: "schedule.create", packageId: id, title, trigger, at: time, condition });
    return id;
  }
  const approve = (id: string, now = T0) => {
    const e = event(id);
    const check = pack(id, now).validation!;
    run({ type: "schedule.approve", scheduleId: e.id, expectedRevision: e.revision, fingerprint: check.fingerprint, acknowledged: check.warnings }, now, second);
  };

  it("publishes a pre-approved package once, at its time and not before", () => {
    const id = scheduled("conference_time", T0 + HOUR);
    approve(id);
    expect(runSchedule(db, T0 + HOUR - 1)).toEqual([]);
    expect(runSchedule(db, T0 + HOUR)).toMatchObject([{ result: "published" }]);
    const after = counts();
    expect(runSchedule(db, T0 + HOUR)).toEqual([]);
    expect(runSchedule(db, T0 + 2 * HOUR)).toEqual([]);
    expect(counts()).toEqual(after);
    expect(pack(id).publishedBy).toBe("Demo Vice-Chair (scheduled)");
    expect(event(id).status).toBe("published");
    expect(() => db.$client.prepare("update crisis_schedule set status = 'scheduled'").run()).toThrow("not rescheduled");
  });

  it("sends anything not pre-approved, or edited since, to review", () => {
    const plain = scheduled("conference_time", T0 + HOUR, "Plain");
    const edited = scheduled("conference_time", T0 + HOUR, "Edited");
    approve(edited);
    add(edited, article("Slipped in afterwards"));
    expect(event(edited).lapsed).toBe(true);
    expect(runSchedule(db, T0 + HOUR).map((f) => f.result)).toEqual(["review", "review"]);
    expect(event(plain).reason).toContain("not pre-approved");
    expect(event(edited).reason).toContain("changed after it was approved");
    expect(titles("public")).not.toContain("Plain");
    publish(plain, T0 + HOUR);
    expect(event(plain).status).toBe("published");
  });

  it("follows the simulation clock, including when the Board moves it forward", () => {
    const id = scheduled("simulation_time", 24 * HOUR);
    approve(id);
    expect(runSchedule(db, T0 + 100 * HOUR)).toEqual([]);
    control(db, chair, { type: "clock.set", instanceId, expectedRevision: instance().revision, time: 25 * HOUR, rate: 1 }, T0 + HOUR);
    expect(runSchedule(db, T0 + HOUR + 1000)).toMatchObject([{ result: "published" }]);
  });

  it("fires a running simulation clock when it reaches the time", () => {
    const id = scheduled("simulation_time", 60_000);
    control(db, chair, { type: "clock.set", instanceId, expectedRevision: instance().revision, time: 0, rate: 60 }, T0);
    control(db, chair, { type: "clock.start", instanceId, expectedRevision: instance().revision }, T0);
    approve(id);
    expect(runSchedule(db, T0 + 999)).toEqual([]);
    expect(runSchedule(db, T0 + 1000)).toMatchObject([{ result: "published" }]);
  });

  it("holds what is badly overdue or came due during a suspension", () => {
    const late = scheduled("conference_time", T0 + HOUR, "Late");
    approve(late);
    expect(runSchedule(db, T0 + HOUR + LATE_LIMIT_MS + 1)).toMatchObject([{ result: "review" }]);
    expect(event(late).reason).toContain("overdue");

    const paused = scheduled("conference_time", T0 + HOUR, "Paused");
    approve(paused);
    control(db, chair, { type: "suspend", instanceId }, T0);
    expect(runSchedule(db, T0 + HOUR)).toMatchObject([{ result: "review" }]);
    expect(event(paused).reason).toContain("suspended");
  });

  it("never publishes a manual or conditional event by itself", () => {
    const manual = scheduled("manual", null, "By hand");
    const conditional = scheduled("conditional", null, "If it happens", "A ceasefire is signed");
    expect(() => approve(conditional)).toThrow("Only a timed event");
    expect(runSchedule(db, T0 + 1000 * HOUR)).toEqual([]);
    const e = event(conditional);
    run({ type: "schedule.met", scheduleId: e.id, expectedRevision: e.revision });
    expect(event(conditional)).toMatchObject({ status: "review" });
    expect(titles("public")).not.toContain("If it happens");
    publish(conditional);
    expect(titles("public")).toContain("If it happens");
    expect(event(manual).status).toBe("scheduled");
  });

  it("cancels, disables and reschedules, and approval does not survive a new time", () => {
    const id = scheduled("conference_time", T0 + HOUR);
    approve(id);
    let e = event(id);
    run({ type: "schedule.update", scheduleId: e.id, expectedRevision: e.revision, title: e.title, trigger: "conference_time", at: T0 + 2 * HOUR, enabled: true });
    expect(event(id).approvedAt).toBeNull();
    approve(id);
    e = event(id);
    run({ type: "schedule.update", scheduleId: e.id, expectedRevision: e.revision, title: e.title, trigger: "conference_time", at: T0 + 2 * HOUR, enabled: false });
    expect(runSchedule(db, T0 + 2 * HOUR)).toEqual([]);
    e = event(id);
    run({ type: "schedule.cancel", scheduleId: e.id, expectedRevision: e.revision });
    expect(event(id).status).toBe("cancelled");
    expect(runSchedule(db, T0 + 3 * HOUR)).toEqual([]);
    expect(pack(id).status).toBe("draft");
    expect(() => approve(id)).toThrow("already been cancelled");
    run({ type: "schedule.create", packageId: id, title: "Again", trigger: "conference_time", at: T0 + 4 * HOUR });
    expect(() => run({ type: "schedule.create", packageId: id, title: "Twice", trigger: "manual" })).toThrow("already scheduled");
  });

  it("holds a package that can no longer be published, and carries on with the rest", () => {
    const broken = scheduled("conference_time", T0 + HOUR, "Broken");
    const map = draftWith("Doomed", place("A place"));
    run({ type: "draft.attach", ...at(broken), draftId: map.draft });
    approve(broken);
    const good = scheduled("conference_time", T0 + HOUR + 1, "Good");
    approve(good);
    db.$client.prepare("update crisis_change set base_revision = 99 where changeset_id = ?").run(map.draft);
    const fired = runSchedule(db, T0 + HOUR + 10);
    expect(fired.map((f) => f.result)).toEqual(["review", "published"]);
    expect(titles("public")).toContain("Good");
    expect(titles("public")).not.toContain("Broken");
  });

  it("neither repeats nor forgets across a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "secretariat-"));
    try {
      const path = join(dir, "s.db");
      world(path);
      const done = scheduled("conference_time", T0 + HOUR, "Before restart");
      approve(done);
      const pending = scheduled("conference_time", T0 + 2 * HOUR, "After restart");
      approve(pending);
      runSchedule(db, T0 + HOUR);
      db.$client.close();

      db = openDatabase(path);
      migrateDatabase(db);
      const before = counts();
      expect(runSchedule(db, T0 + HOUR + 1000)).toEqual([]);
      expect(counts()).toEqual(before);
      expect(runSchedule(db, T0 + 2 * HOUR + 1000)).toMatchObject([{ result: "published" }]);
      expect(titles("public").filter((t) => t === "Before restart")).toHaveLength(1);
      expect(db.select().from(crisisSchedule).all().every((s) => s.status === "published")).toBe(true);
      db.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("history and feed", () => {
  it("keeps every revision of a corrected article and tells readers of the correction", () => {
    const first = newPackage("First");
    add(first, article("Ten ships sighted"));
    publish(first);
    const found = desk().live.find((l) => l.data.title === "Ten ships sighted")!;
    const fix = newPackage("Correction");
    run({ type: "item.save", ...at(fix), entityId: found.id, kind: "publication", data: { ...found.data, title: "Two ships sighted", correction: "The number was wrong." } });
    expect(titles("public")).toContain("Ten ships sighted");
    publish(fix);
    expect(revisionsOf(db, instanceId, found.id).map((r) => [r.revision, JSON.parse(r.data).title])).toEqual([
      [2, "Two ships sighted"],
      [1, "Ten ships sighted"],
    ]);
    expect(pack(first).published).toMatchObject([{ revision: 1, title: "Ten ships sighted" }]);
    expect(feedOf(projectorView(db, T0).items, "public").find((e) => e.id === found.id)).toMatchObject({ title: "Two ships sighted", correction: "The number was wrong.", label: "Official crisis bulletin" });
  });

  it("orders the feed by simulation time and names each sort of thing", () => {
    const id = newPackage();
    add(id, article("Old news", { category: "news", datedAt: 1000 }));
    add(id, article("A claim", { category: "claim", byline: "An invented state", datedAt: 3000 }));
    add(id, article("Eyes only", { category: "briefing", datedAt: 2000 }), only(a.id));
    add(id, article("Now", { marquee: "Line for the wall", spotlight: true, standfirst: "Look here." }));
    control(db, chair, { type: "clock.set", instanceId, expectedRevision: instance().revision, time: 5000, rate: 1 }, T0);
    publish(id);
    const mine = feedOf(cabinetView(db, a.id, T0).items, "delegation").filter((e) => ["Old news", "A claim", "Eyes only", "Now"].includes(e.title));
    expect(mine.map((e) => [e.title, e.label, e.at])).toEqual([
      ["Now", "Official crisis bulletin", 5000],
      ["A claim", "National claim", 3000],
      ["Eyes only", "Confidential briefing", 2000],
      ["Old news", "News (fictional press)", 1000],
    ]);
    const wall = broadcastOf(projectorView(db, T0).items);
    expect(wall.marquee.map((m) => m.line)).toEqual(["Line for the wall"]);
    expect(wall.spotlight).toMatchObject({ title: "Now", standfirst: "Look here." });
  });
});
