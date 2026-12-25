import { eq } from "drizzle-orm";
import jsQR from "jsqr";
import qrcode from "qrcode-generator";
import { beforeEach, describe, expect, it } from "vitest";
import { autoScene, project } from "@/lib/display/project";
import { SCENE_IDS, SceneRequest, type SceneId } from "@/lib/display/scenes";
import type { Command } from "@/lib/procedure/commands";
import { remainingMs } from "@/lib/procedure/timer";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { auditEvent, systemSettings } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { DisplayCommand, DisplayConflict, executeDisplay, getProgramme, readDisplayState } from "@/server/display";
import { execute, getSnapshot } from "@/server/proceedings";

const chair = { id: 1, name: "Chair" };
let db: Db;
let now: number;

const snap = () => getSnapshot(db, now);
const run = (command: Command) => execute(db, chair, snap().revision, command, now);
const byCode = (code: string) => snap().delegations.find((d) => d.code === code)!.id;
const wall = () => getProgramme(db, now).scene;
const content = () => wall().content;
const request = (scene: SceneId, params: Record<string, unknown> = {}) => SceneRequest.parse({ scene, params });
const display = (command: Record<string, unknown>) =>
  executeDisplay(db, chair, DisplayCommand.parse({ expectedRevision: readDisplayState(db).revision, ...command }), now);
const take = (scene: SceneId, params: Record<string, unknown> = {}) => display({ type: "take", request: { scene, params } });

function rollCall() {
  run({ type: "session.open" });
  run({ type: "stage.move", to: "roll_call" });
  for (const d of snap().delegations) run({ type: "attendance.mark", delegationId: d.id, status: "present" });
}

function carry(motion: "moderated" | "unmoderated" | "round_robin" | "lobbying" | "formal_debate", topic = "Orbital debris") {
  run({ type: "motion.propose", motion, proposerId: byCode("ALD"), topic });
  const id = snap().proceedings.motions.at(-1)!.id;
  run({ type: "motion.openVote", motionId: id });
  run({ type: "motion.record", motionId: id, votesFor: 30, votesAgainst: 2 });
  return id;
}

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  now = Date.UTC(2026, 0, 1, 9);
});

describe("automatic scene mode", () => {
  it("follows the sitting from opening to adjournment", () => {
    expect(content().kind).toBe("opening");
    run({ type: "session.open" });
    expect(content().kind).toBe("opening");
    run({ type: "stage.move", to: "roll_call" });
    expect(content().kind).toBe("roll_call");
    for (const d of snap().delegations) run({ type: "attendance.mark", delegationId: d.id, status: "present" });
    expect(content()).toMatchObject({ kind: "roll_call", present: 42, quorumNeeded: 22, quorum: true });

    run({ type: "stage.move", to: "opening_speeches" });
    run({ type: "queue.recognize", queue: "opening" });
    const speech = content();
    expect(speech).toMatchObject({ kind: "opening_speeches", speaker: { name: "Aldmere" } });
    if (speech.kind === "opening_speeches") expect(speech.next.map((w) => w.code)).toEqual(["ARV", "BAS", "BEL", "BRI", "CAL"]);

    // A motion entered during a speech does not take the clock off the wall.
    run({ type: "timer.start", target: "floor" });
    run({ type: "motion.propose", motion: "moderated", proposerId: byCode("BAS"), topic: "Debris" });
    expect(content().kind).toBe("opening_speeches");
    run({ type: "aside.open", kind: "poi", delegationId: byCode("CAS") });
    expect(content()).toMatchObject({ kind: "questions", questioner: { code: "CAS" }, respondent: { code: "ALD" } });
    run({ type: "aside.close" });
    run({ type: "timer.end", target: "floor" });
    expect(content()).toMatchObject({ kind: "motion", topic: "Debris", requirement: expect.stringContaining("Simple majority") });

    const id = snap().proceedings.motions.at(-1)!.id;
    run({ type: "motion.openVote", motionId: id });
    expect(content()).toMatchObject({ kind: "voting", eligible: 42, needed: 22 });
    run({ type: "motion.record", motionId: id, votesFor: 40, votesAgainst: 1 });
    // The result is never published by itself.
    expect(content().kind).toBe("moderated");
    run({ type: "consultation.close" });

    carry("unmoderated");
    expect(content().kind).toBe("unmoderated");
    run({ type: "consultation.close" });
    carry("round_robin");
    expect(content().kind).toBe("round_robin");
    run({ type: "consultation.close" });
    carry("lobbying");
    expect(content().kind).toBe("lobbying");
    carry("formal_debate");
    expect(content().kind).toBe("for_against");
    run({ type: "queue.add", queue: "debate", delegationId: byCode("BEL"), role: "for" });
    run({ type: "queue.add", queue: "debate", delegationId: byCode("BRI"), role: "main_submitter" });
    run({ type: "queue.add", queue: "debate", delegationId: byCode("CAL"), role: "co_submitter" });
    run({ type: "queue.recognize", queue: "debate" });
    expect(content()).toMatchObject({ kind: "main_submitter", next: [{ code: "CAL" }] });
    run({ type: "timer.start", target: "floor" });
    run({ type: "timer.end", target: "floor" });
    run({ type: "queue.recognize", queue: "debate" });
    expect(content().kind).toBe("co_submitters");
    run({ type: "timer.start", target: "floor" });
    run({ type: "timer.end", target: "floor" });
    run({ type: "queue.recognize", queue: "debate" });
    expect(content()).toMatchObject({ kind: "for_against", side: "for", speaker: { code: "BEL" } });

    run({ type: "session.suspend" });
    expect(content().kind).toBe("intermission");
    run({ type: "session.resume" });
    run({ type: "session.adjourn" });
    expect(content()).toMatchObject({ kind: "adjournment", session: 1 });
  });

  it("never chooses a sample scene, a result or an announcement", () => {
    rollCall();
    run({ type: "stage.move", to: "formal_debate" });
    run({ type: "stage.move", to: "amendments" });
    const forbidden: SceneId[] = ["result", "announcement", "resolution_intro", "original_pdf", "amendment_window", "amendment", "amendment_speech", "scrapped"];
    expect(forbidden).not.toContain(autoScene(snap()));
    run({ type: "stage.move", to: "voting" });
    expect(autoScene(snap())).toBe("opening");
    expect(wall().sample).toBe(false);
  });
});

describe("public projection", () => {
  it("carries nothing the Board keeps to itself", () => {
    rollCall();
    run({ type: "stage.move", to: "opening_speeches" });
    run({ type: "timer.custom", seconds: 60, delegationId: byCode("ALD"), label: "SECRET-LABEL" });
    run({ type: "point.raise", point: "procedural", delegationId: byCode("BAS"), note: "SECRET-NOTE" });
    const point = snap().proceedings.points[0]!.id;
    run({ type: "point.hear", pointId: point });
    run({ type: "point.rule", pointId: point, outcome: "denied", ruling: "SECRET-RULING" });
    run({ type: "appeal.raise", pointId: point, delegationId: byCode("BAS"), note: "SECRET-APPEAL" });
    run({ type: "attendance.mark", delegationId: byCode("CAS"), status: "absent", note: "SECRET-ABSENCE" });

    const facts = snap();
    for (const scene of SCENE_IDS) {
      for (const sample of [false, true]) {
        const sent = JSON.stringify(project(facts, { internetPolicy: "unstated" }, request(scene, { sample }), now));
        expect(sent, `${scene} ${sample}`).not.toMatch(/SECRET|passwordHash|accessCode|access|chair\.demo|Demo Chair|revision|"late"/);
      }
    }
    expect(JSON.stringify(getProgramme(db, now))).not.toContain("SECRET");
    expect(content()).toMatchObject({ kind: "opening_speeches", label: "Speaking time" });
  });

  it("builds every scene from labelled sample content", () => {
    for (const scene of SCENE_IDS) {
      const made = project(snap(), { internetPolicy: "unstated" }, request(scene, { sample: true }), now);
      expect(made.content.kind).toBe(scene);
      expect(made.sample).toBe(true);
    }
  });
});

describe("production control", () => {
  it("holds a taken scene until automatic mode is restored", () => {
    rollCall();
    take("announcement", { headline: "Notice", text: "Lunch is at one." });
    expect(content()).toEqual({ kind: "announcement", headline: "Notice", text: "Lunch is at one." });
    run({ type: "stage.move", to: "opening_speeches" });
    expect(content().kind).toBe("announcement");
    display({ type: "auto" });
    expect(content().kind).toBe("opening_speeches");
    display({ type: "hold" });
    run({ type: "stage.move", to: "floor" });
    // Held, but the record no longer has opening speeches: the holding screen, never sample content.
    expect(wall()).toMatchObject({ sample: false, content: { kind: "opening" } });
  });

  it("refuses to take a scene the record cannot fill, unless sample content is asked for", () => {
    expect(() => take("amendment")).toThrow(/nothing/);
    expect(() => take("announcement")).toThrow(/nothing/);
    expect(readDisplayState(db).revision).toBe(0);
    take("amendment", { sample: true });
    expect(wall()).toMatchObject({ sample: true, content: { kind: "amendment" } });
  });

  it("publishes only the result the Board named", () => {
    rollCall();
    const first = carry("lobbying", "First");
    take("result", { motionId: first });
    carry("formal_debate", "Second");
    expect(content()).toMatchObject({ kind: "result", question: expect.stringContaining("First"), votesFor: 30 });
    expect(() => take("result")).toThrow(/nothing/);
  });

  it("blanks without a current revision, sends no content while blanked, and restores", () => {
    rollCall();
    take("announcement", { text: "On the wall" });
    executeDisplay(db, chair, { type: "blank" }, now);
    const blank = getProgramme(db, now).scene;
    expect(blank.content).toEqual({ kind: "blank" });
    expect(JSON.stringify(blank)).not.toMatch(/On the wall|Disarmament|Aldmere|CISMUN/);
    run({ type: "stage.move", to: "opening_speeches" });
    expect(content().kind).toBe("blank");
    display({ type: "restore" });
    expect(content()).toMatchObject({ kind: "announcement", text: "On the wall" });
  });

  it("refuses a command decided on an out of date screen, and records each one that applies", () => {
    display({ type: "internet", policy: "permitted" });
    expect(() => executeDisplay(db, chair, { type: "auto", expectedRevision: 0 }, now)).toThrow(DisplayConflict);
    take("intermission", { minutes: 15, returnAt: 1 });
    // The return time comes from the server clock, not from the browser.
    expect(content()).toMatchObject({ kind: "intermission", returnAt: now + 15 * 60_000 });
    take("original_pdf", { sample: true });
    display({ type: "view", documentId: 99, page: 2, fit: "width", zoom: 1, x: 0.5, y: 0 });
    expect(content()).toMatchObject({ kind: "original_pdf", page: 1 });
    const actions = db.select().from(auditEvent).all().map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["display.internet", "display.take"]));
  });

  it("leaves committee revisions alone", () => {
    const before = snap().revision;
    display({ type: "blank" });
    expect(snap().revision).toBe(before);
  });

  it("blanks the wall if the stored display state cannot be read", () => {
    display({ type: "auto" });
    db.update(systemSettings).set({ value: "not json" }).where(eq(systemSettings.key, "display.state")).run();
    expect(content().kind).toBe("blank");
  });
});

describe("timer synchronisation", () => {
  it("sends facts from which screens with different clocks compute the same time", () => {
    rollCall();
    run({ type: "stage.move", to: "opening_speeches" });
    run({ type: "queue.recognize", queue: "opening" });
    run({ type: "timer.start", target: "floor" });
    now += 30_000;
    const sent = getProgramme(db, now);
    const c = sent.scene.content;
    if (c.kind !== "opening_speeches" || !c.clock) throw new Error("expected a speech");
    for (const deviceClock of [sent.now - 3_600_000, sent.now + 45_000]) {
      const offset = sent.now - deviceClock;
      expect(remainingMs(c.clock, deviceClock + 10_000 + offset)).toBe(50_000);
    }
  });
});

it("draws a QR code that reads back as the portal address", () => {
  const url = "https://delegates.example.org/delegate";
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const scale = 4;
  const size = (qr.getModuleCount() + 8) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [row, col] = [Math.floor(y / scale) - 4, Math.floor(x / scale) - 4];
      if (row >= 0 && col >= 0 && row < qr.getModuleCount() && col < qr.getModuleCount() && qr.isDark(row, col)) pixels.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
    }
  expect(jsQR(pixels, size, size)?.data).toBe(url);
});

describe("the queue of motions on the wall", () => {
  it("shows the motion to be voted and those behind it, and what stands behind a vote", () => {
    rollCall();
    run({ type: "stage.move", to: "floor" });
    run({ type: "motion.propose", motion: "moderated", proposerId: byCode("ALD"), topic: "Debris", totalSeconds: 600, speakerSeconds: 60 });
    run({ type: "motion.propose", motion: "unmoderated", proposerId: byCode("BAS"), topic: "Drafting", totalSeconds: 900 });
    expect(content()).toMatchObject({ kind: "motion", title: "Unmoderated consultation of the whole", waiting: [{ title: "Moderated caucus", times: "10:00, 60s each" }] });
    run({ type: "motion.openVote", motionId: snap().proceedings.motions.find((m) => m.type === "unmoderated")!.id });
    expect(content()).toMatchObject({ kind: "voting", others: ["Moderated caucus"] });
  });
});
