import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { Autosaver, draftKey, forgetDrafts, type SaveResult } from "@/lib/crisis/autosave";
import type { Content, DelegateCommand, DocumentType } from "@/lib/crisis/documents";
import type { RichText } from "@/lib/crisis/richtext";
import type { Channel } from "@/lib/crisis/types";
import { adjudicate, adjudicationDesk } from "@/server/crisis/adjudication";
import { createDevScenario } from "@/server/crisis/dev-scenario";
import { delegateCommand, delegateDesk, type Author } from "@/server/crisis/documents";
import { activate, control } from "@/server/crisis/instance";
import { cabinetState, markRead, stateTag } from "@/server/crisis/notices";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { crisisEntity, crisisInstance, crisisNoticeRead, crisisRevision } from "@/server/db/crisis-schema";
import { delegation } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { isPublicRequestAllowed } from "@/server/ingress";

const chair = { id: 1, name: "Demo Chair" };
const T = 1_000_000_000;
const MIN = 60_000;
const words = (text: string): RichText => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const content = (part: Partial<Content> = {}): Content => ({ title: "Quiet harbour", body: words("Invented words."), attribution: "attributed", pseudonym: "", partyIds: [], actorIds: [], addressee: "", locationIds: [], attachmentIds: [], ...part });

let db: Db;
let instanceId: number;
let a: Author, b: Author, c: Author;
const revision = () => db.select().from(crisisInstance).get()!.revision;
const open = (channel: Channel, minutes?: number, now = T) => control(db, chair, { type: "channel.open", instanceId, expectedRevision: revision(), channel, ...(minutes && { minutes }) }, now);

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  const scenarioId = createDevScenario(db);
  [, , a, b, c] = db.select().from(delegation).orderBy(asc(delegation.position), asc(delegation.name)).all() as unknown as Author[] as [Author, Author, Author, Author, Author];
  instanceId = activate(db, chair, { scenarioId, mode: "live", simulationStart: 0 }, T);
  for (const channel of ["delegate_access", "directive", "communique", "press_release", "signature", "intelligence_sharing"] as const) open(channel);
});

const run = (who: Author, command: DelegateCommand, now = T) => delegateCommand(db, who, command, now);
const docOf = (who: Author, id: string) => delegateDesk(db, who, T).documents.find((d) => d.id === id)!;
const draft = (who: Author, part: Partial<Content> = {}, documentType: DocumentType = "directive") => {
  const documentId = run(who, { type: "create", documentType }).documentId!;
  run(who, { type: "save", documentId, revision: 1, content: content(part) });
  return documentId;
};
const act = (who: Author, type: "open" | "submit", documentId: string, now = T) => run(who, { type, documentId, revision: docOf(who, documentId).revision }, now);
const notices = (who: Author, now = T) => cabinetState(db, who, now).notices;
const desk = () => adjudicationDesk(db, chair);
const caseFor = (documentId: string) => adjudicate(db, chair, instanceId, { type: "case.create", title: "BOARD FILE NAME", documentIds: [documentId] }, T).caseId!;
const caseRevision = (caseId: string) => desk().cases.find((x) => x.id === caseId)!.revision;
const decide = (caseId: string) =>
  adjudicate(db, chair, instanceId, { type: "case.decide", caseId, expectedRevision: caseRevision(caseId), outcome: "partially_executed", progress: "initiated", account: "SECRET ACCOUNT", acknowledged: true }, T);
const release = (caseId: string, message: string) => adjudicate(db, chair, instanceId, { type: "outcome.release", caseId, expectedRevision: caseRevision(caseId), message }, T);

describe("released outcomes", () => {
  it("are sent only when the Board releases them, to the author and joint signatories", () => {
    const id = draft(a, { partyIds: [b.id] });
    act(a, "open", id);
    const v = docOf(b, id).versions.at(-1)!;
    run(b, { type: "sign", documentId: id, version: v.number, hash: v.hash });
    act(a, "submit", id);
    const caseId = caseFor(id);
    expect(() => release(caseId, "")).toThrow("Record an outcome");
    decide(caseId);
    expect(delegateDesk(db, a, T).outcomes).toEqual([]);

    release(caseId, "Partly done.");
    for (const who of [a, b]) {
      expect(delegateDesk(db, who, T).outcomes).toMatchObject([{ documentId: id, outcome: "partially_executed", progress: "initiated", message: "Partly done." }]);
      expect(notices(who).some((n) => n.kind === "outcome" && n.title.includes("Partially executed"))).toBe(true);
      expect(JSON.stringify(cabinetState(db, who, T))).not.toMatch(/SECRET ACCOUNT|BOARD FILE NAME/);
    }
    expect(delegateDesk(db, c, T).outcomes).toEqual([]);
    expect(JSON.stringify(cabinetState(db, c, T))).not.toMatch(/Quiet harbour|Partly done/);
    expect(() => release(caseId, "Partly done.")).toThrow("already been told");
    release(caseId, "A fuller account.");
    expect(delegateDesk(db, a, T).outcomes).toHaveLength(2);
    expect(() => db.$client.prepare("update crisis_outcome_release set message = 'x'").run()).toThrow("not altered");
    expect(() => db.$client.prepare("delete from crisis_outcome_release").run()).toThrow("kept");
  });
});

describe("a later version", () => {
  it("must be decided again before anything is released about it", () => {
    const id = draft(a);
    act(a, "submit", id);
    const caseId = caseFor(id);
    decide(caseId);
    run(a, { type: "save", documentId: id, revision: docOf(a, id).revision, content: content({ title: "Second thoughts" }) });
    act(a, "submit", id, T + MIN);
    expect(() => release(caseId, "Done.")).toThrow("newer version");
    expect(delegateDesk(db, a, T).outcomes).toEqual([]);
  });
});

describe("notifications", () => {
  it("name only what the delegation holds, and remember what it has read", () => {
    const id = draft(a, { partyIds: [b.id] });
    expect(notices(b).some((n) => n.kind === "signature")).toBe(false);
    act(a, "open", id);
    const asked = notices(b).find((n) => n.kind === "signature")!;
    expect(asked).toMatchObject({ unread: true, section: "documents", target: id });
    expect(JSON.stringify(notices(c))).not.toContain("Quiet harbour");

    // Another delegation cannot mark it, and nothing is stored for the attempt.
    markRead(db, c, [asked.key, "question:invented"], T);
    expect(db.select().from(crisisNoticeRead).all()).toEqual([]);
    markRead(db, b, [asked.key, asked.key], T);
    markRead(db, b, [asked.key], T);
    expect(db.select().from(crisisNoticeRead).all()).toHaveLength(1);
    expect(notices(b).find((n) => n.key === asked.key)!.unread).toBe(false);

    const v = docOf(b, id).versions.at(-1)!;
    run(b, { type: "sign", documentId: id, version: v.number, hash: v.hash });
    expect(notices(b).some((n) => n.kind === "signature")).toBe(false);
    expect(notices(a).some((n) => n.kind === "signatory" && n.title.startsWith(b.name))).toBe(true);
  });

  it("list a clarification first, to its author alone", () => {
    const id = draft(a);
    act(a, "submit", id);
    adjudicate(db, chair, instanceId, { type: "clarify.ask", documentId: id, question: "Which harbour?" }, T);
    expect(notices(a)[0]).toMatchObject({ kind: "question", target: id, unread: true });
    expect(JSON.stringify(cabinetState(db, b, T))).not.toContain("Which harbour?");
  });

  it("are not sent once delegate access is closed", () => {
    control(db, chair, { type: "channel.close", instanceId, channel: "delegate_access" }, T);
    expect(cabinetState(db, a, T)).toMatchObject({ view: { available: false, items: [] }, notices: [], desk: { documents: [], outcomes: [] } });
  });

  it("can be marked through the public listener, which still reaches nothing of the Board's", () => {
    expect(isPublicRequestAllowed("POST", "/api/delegate/crisis/notices")).toBe(true);
    expect(isPublicRequestAllowed("GET", "/api/delegate/crisis?tag=abc")).toBe(true);
    expect(isPublicRequestAllowed("POST", "/api/eb/crisis/adjudication")).toBe(false);
  });
});

describe("reconnection", () => {
  it("answers 'unchanged' while only the clocks have moved, and not otherwise", () => {
    control(db, chair, { type: "clock.start", instanceId, expectedRevision: revision() }, T);
    const tag = stateTag(cabinetState(db, a, T));
    expect(stateTag(cabinetState(db, a, T + 5 * MIN))).toBe(tag);
    draft(a);
    expect(stateTag(cabinetState(db, a, T + 5 * MIN))).not.toBe(tag);
  });

  it("accepts a save repeated after a lost reply, and still refuses a different one", () => {
    const id = run(a, { type: "create", documentType: "directive" }).documentId!;
    const save: DelegateCommand = { type: "save", documentId: id, revision: 1, content: content() };
    run(a, save);
    run(a, save);
    expect(docOf(a, id).revision).toBe(2);
    expect(() => run(a, { ...save, content: content({ title: "Other" }) })).toThrow("changed before your action");
    expect(() => run(b, save)).toThrow("does not exist");
  });
});

describe("deadlines", () => {
  const due = T + 10 * MIN;

  it("refuse submitting, signing and sharing from the moment they pass; drafting goes on", () => {
    open("directive", 10);
    open("signature", 10);
    const early = draft(a, { title: "Early" });
    const late = draft(a, { title: "Late" });
    act(a, "submit", early, due - 1);
    expect(() => act(a, "submit", late, due)).toThrow("deadline has passed");
    run(a, { type: "save", documentId: late, revision: docOf(a, late).revision, content: content({ title: "Later still" }) }, due + MIN);

    const pact = draft(a, { partyIds: [b.id] }, "agreement");
    act(a, "open", pact, due - 1);
    const v = docOf(b, pact).versions.at(-1)!;
    expect(() => run(b, { type: "sign", documentId: pact, version: v.number, hash: v.hash }, due)).toThrow("deadline has passed");
    expect(cabinetState(db, a, due).view.channels.find((x) => x.channel === "directive")!.open).toBe(false);
  });

  it("stop while the crisis is suspended and start again with the time that was left", () => {
    open("directive", 10);
    const id = draft(a);
    control(db, chair, { type: "suspend", instanceId }, T + 4 * MIN);
    expect(() => act(a, "submit", id, T + 5 * MIN)).toThrow("suspended");
    control(db, chair, { type: "resume", instanceId, expectedRevision: revision() }, T + 60 * MIN);
    expect(notices(a, T + 60 * MIN).find((n) => n.kind === "deadline")!.key).toBe(`deadline:directive:${T + 66 * MIN}`);
    expect(() => act(a, "submit", id, T + 66 * MIN)).toThrow("deadline has passed");
    control(db, chair, { type: "channel.extend", instanceId, expectedRevision: revision(), channel: "directive", minutes: 5 }, T + 66 * MIN);
    act(a, "submit", id, T + 67 * MIN);
  });
});

describe("the authoritative world", () => {
  it("is not altered by anything a delegation does", () => {
    const world = () => JSON.stringify([db.select().from(crisisEntity).all(), db.select().from(crisisRevision).all()]);
    const before = world();
    const id = draft(a, { partyIds: [b.id] });
    act(a, "open", id);
    const v = docOf(b, id).versions.at(-1)!;
    run(b, { type: "sign", documentId: id, version: v.number, hash: v.hash });
    act(a, "submit", id);
    run(a, { type: "withdraw", documentId: id, revision: docOf(a, id).revision });
    markRead(db, a, notices(a).map((n) => n.key), T);
    expect(world()).toBe(before);
  });
});

describe("autosave", () => {
  const memory = () => {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() {
        return map.size;
      },
    };
  };
  const key = draftKey(3, "doc");
  const make = (store: ReturnType<typeof memory>, send: (text: string, revision: number) => Promise<SaveResult>, revision = 1, saved = "old") => new Autosaver<string>({ key, revision, saved, store, send });
  const offline = async (): Promise<SaveResult> => ({ ok: false, status: 0, error: "Not connected." });

  it("keeps what was typed through a lost connection and a reload, then saves it", async () => {
    const store = memory();
    const first = make(store, offline);
    first.change("typed");
    expect(await first.flush()).toBe(false);
    expect(first.snapshot).toMatchObject({ state: "unsaved", conflict: false, error: "Not connected." });
    expect(first.retries).toBe(1);

    const sent: [string, number][] = [];
    const again = make(store, async (text, revision) => (sent.push([text, revision]), { ok: true, revision: 2 }));
    expect(again.unsaved).toBe("typed");
    expect(await again.flush()).toBe(true);
    expect(sent).toEqual([["typed", 1]]);
    expect(store.map.size).toBe(0);
  });

  it("asks before writing over a newer revision", async () => {
    const store = memory();
    make(store, offline).change("mine");
    const sent: number[] = [];
    const later = make(store, async (_, revision) => (sent.push(revision), { ok: true, revision: revision + 1 }), 4, "theirs");
    expect(later.snapshot.conflict).toBe(true);
    expect(await later.flush()).toBe(false);
    expect(sent).toEqual([]);
    expect(await later.keepMine(4)).toBe(true);
    expect(sent).toEqual([4]);
  });

  it("sends one save at a time and keeps typing that arrives during one", async () => {
    const store = memory();
    const sent: [string, number][] = [];
    let release = () => {};
    const saver = make(store, (text, revision) => {
      sent.push([text, revision]);
      return new Promise((resolve) => (release = () => resolve({ ok: true, revision: revision + 1 })));
    });
    saver.change("one");
    const first = saver.flush();
    const second = saver.flush();
    await Promise.resolve();
    saver.change("two");
    release();
    await first;
    expect(store.map.get(key)).toContain("two");
    await Promise.resolve();
    release();
    expect(await second).toBe(true);
    expect(sent).toEqual([["one", 1], ["two", 2]]);
  });

  it("is kept apart for each delegation and forgotten at sign-out", () => {
    const store = memory();
    make(store, offline).change("ours");
    store.setItem("secretariat.map.delegate", "{}");
    expect(new Autosaver<string>({ key: draftKey(4, "doc"), revision: 1, saved: "old", store, send: offline }).unsaved).toBeNull();
    forgetDrafts(store);
    expect([...store.map.keys()]).toEqual(["secretariat.map.delegate"]);
  });
});
