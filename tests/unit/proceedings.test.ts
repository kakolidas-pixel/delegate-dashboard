import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Command } from "@/lib/procedure/commands";
import { ProceduralError } from "@/lib/procedure/engine";
import { canMove } from "@/lib/procedure/machine";
import { remainingMs } from "@/lib/procedure/timer";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { auditEvent } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { ConflictError, execute, getSnapshot } from "@/server/proceedings";

const chair = { id: 1, name: "Chair" };
const viceChair = { id: 2, name: "Vice-Chair" };
let db: Db;
let now: number;

const snap = () => getSnapshot(db, now);
const p = () => snap().proceedings;
/** Acts on the latest revision, as a member whose screen is current would. */
const run = (command: Command) => execute(db, chair, snap().revision, command, now);
const tick = (seconds: number) => (now += seconds * 1000);
const byCode = (code: string) => snap().delegations.find((d) => d.code === code)!.id;
const mark = (code: string, status: "present" | "present_voting" | "absent" | "pending" = "present") =>
  run({ type: "attendance.mark", delegationId: byCode(code), status });
const codes = (queue: "opening" | "consultation" | "debate") => {
  const names = new Map(snap().delegations.map((d) => [d.id, d.code]));
  return p().queues[queue].filter((e) => e.status !== "removed").map((e) => names.get(e.delegationId)!);
};

function setup(path = ":memory:") {
  db = openDatabase(path);
  migrateDatabase(db);
  seedDemo(db);
  now = Date.UTC(2026, 0, 1, 9);
}

/** Opens the committee, takes the roll (everyone present but `absent`) and leaves it at roll call. */
function called(absent: string[] = []) {
  run({ type: "session.open" });
  run({ type: "stage.move", to: "roll_call" });
  for (const d of snap().delegations) mark(d.code, absent.includes(d.code) ? "absent" : "present");
}

function inOpeningSpeeches(absent: string[] = []) {
  called(absent);
  run({ type: "stage.move", to: "opening_speeches" });
}

beforeEach(() => setup());

describe("state machine", () => {
  it("lists what may follow what", () => {
    expect(canMove("opening", "roll_call")).toBe(true);
    expect(canMove("opening", "voting")).toBe(false);
    expect(canMove("opening_speeches", "voting")).toBe(false);
    expect(canMove("formal_debate", "amendments")).toBe(true);
  });

  it("refuses invalid transitions and leaves no trace", () => {
    expect(() => run({ type: "stage.move", to: "roll_call" })).toThrow(/Open the session/);
    run({ type: "session.open" });
    const before = snap().revision;
    expect(() => run({ type: "stage.move", to: "voting" })).toThrow(ProceduralError);
    expect(() => run({ type: "session.open" })).toThrow(ProceduralError);
    expect(() => run({ type: "session.resume" })).toThrow(ProceduralError);
    expect(snap().revision).toBe(before);
  });

  it("leaves the roll call without a quorum requirement and prevents present_voting from switching to present", () => {
    run({ type: "session.open" });
    run({ type: "stage.move", to: "roll_call" });
    mark("ALD", "present_voting");
    expect(() => mark("ALD", "present")).toThrow(/cannot switch to present/);
    mark("ALD", "absent");
    expect(snap().delegations.find((d) => d.code === "ALD")).toMatchObject({ attendance: "absent" });
    run({ type: "stage.move", to: "opening_speeches" });
    expect(p().stage).toBe("opening_speeches");
  });

  it("blocks business while suspended and resumes where it was", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    run({ type: "timer.start", target: "floor" });
    tick(20);
    run({ type: "session.suspend" });
    tick(600);
    expect(() => run({ type: "timer.start", target: "floor" })).toThrow(/suspended/);
    run({ type: "session.resume" });
    expect(p().stage).toBe("opening_speeches");
    expect(p().floor!.status).toBe("paused");
    expect(remainingMs(p().floor!, now)).toBe(70_000);
  });
});

describe("roll call and opening speeches", () => {
  it("builds the list in roll call order without the absent", () => {
    inOpeningSpeeches(["ARV", "BEL"]);
    expect(codes("opening").slice(0, 4)).toEqual(["ALD", "BAS", "BRI", "CAL"]);
    expect(codes("opening")).toHaveLength(40);
  });

  it("follows the roll order set on the roster", () => {
    const d = snap().delegations.find((x) => x.code === "ZEN")!;
    for (const other of snap().delegations.filter((x) => x.code !== "ZEN"))
      run({ type: "roster.update", delegationId: other.id, code: other.code, name: other.name, fullName: other.fullName, voting: true, position: 1 });
    expect(snap().delegations[0]!.id).toBe(d.id);
  });

  it("adds late arrivals to the end and records them and corrections", () => {
    inOpeningSpeeches(["ARV"]);
    mark("ARV", "present_voting");
    expect(codes("opening").at(-1)).toBe("ARV");
    expect(snap().delegations.find((d) => d.code === "ARV")).toMatchObject({ late: true, attendance: "present_voting" });
    const last = db.select().from(auditEvent).all().at(-1)!;
    expect(last.action).toBe("attendance.corrected");
    expect(JSON.parse(last.detail!).change).toMatchObject({ from: "absent", to: "present_voting", late: true });
    // Marked absent again, the place stays but the next call passes over it.
    mark("ALD", "absent");
    run({ type: "queue.recognize", queue: "opening" });
    expect(codes("opening")[0]).toBe("ALD");
    expect(p().floor!.delegationId).toBe(byCode("BAS"));
  });

  it("skips, restores, recognises out of order and never twice", () => {
    inOpeningSpeeches();
    const [first, second] = p().queues.opening;
    run({ type: "queue.skip", queue: "opening", entryId: first!.id });
    run({ type: "queue.recognize", queue: "opening" });
    expect(p().floor!.delegationId).toBe(second!.delegationId);
    expect(() => run({ type: "queue.recognize", queue: "opening" })).toThrow(/has not spoken yet/);
    run({ type: "timer.start", target: "floor" });
    expect(() => run({ type: "queue.recognize", queue: "opening" })).toThrow(/still has time/);
    run({ type: "timer.end", target: "floor" });
    run({ type: "queue.restore", queue: "opening", entryId: first!.id });
    run({ type: "queue.recognize", queue: "opening", entryId: first!.id });
    expect(p().floor!.delegationId).toBe(first!.delegationId);
    expect(() => run({ type: "queue.add", queue: "opening", delegationId: first!.delegationId })).toThrow(/already/);
    expect(() => run({ type: "queue.recognize", queue: "opening", entryId: second!.id })).toThrow(ProceduralError);
  });

  it("keeps the list with the agenda for the next session", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    run({ type: "timer.start", target: "floor" });
    run({ type: "session.adjourn" });
    const agendaA = snap().agendas[0]!.id;
    run({ type: "session.create", agendaId: agendaA });
    run({ type: "session.open" });
    expect(snap().counts.pending).toBe(42);
    expect(p().queues.opening[0]!.status).toBe("spoken");
    run({ type: "stage.move", to: "roll_call" });
    for (const d of snap().delegations) mark(d.code);
    expect(snap().moves[0]).toBe("opening_speeches");
  });

  it("keeps the two agendas apart", () => {
    inOpeningSpeeches();
    run({ type: "session.adjourn" });
    run({ type: "session.create", agendaId: snap().agendas[1]!.id });
    run({ type: "session.open" });
    expect(p().queues.opening).toEqual([]);
    expect(p().openingGenerated).toBe(false);
  });
});

describe("timers", () => {
  it("measures from server time through pause, extension and overtime", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    run({ type: "timer.start", target: "floor" });
    tick(50);
    run({ type: "timer.pause", target: "floor" });
    tick(1000);
    expect(remainingMs(p().floor!, now)).toBe(40_000);
    run({ type: "timer.extend", target: "floor", seconds: 30 });
    run({ type: "timer.start", target: "floor" });
    tick(100);
    expect(remainingMs(p().floor!, now)).toBe(-30_000);
    run({ type: "timer.reset", target: "floor" });
    expect(remainingMs(p().floor!, now)).toBe(90_000);
    // A reset speech has not been made, so the next speaker cannot be called over it.
    expect(() => run({ type: "queue.recognize", queue: "opening" })).toThrow(/has not spoken yet/);
  });

  it("survives a server restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "secretariat-"));
    try {
      const file = join(dir, "s.db");
      db.$client.close();
      setup(file);
      inOpeningSpeeches();
      run({ type: "queue.recognize", queue: "opening" });
      run({ type: "timer.start", target: "floor" });
      db.$client.close();
      db = openDatabase(file);
      tick(35);
      expect(p().floor).toMatchObject({ status: "running" });
      expect(remainingMs(p().floor!, now)).toBe(55_000);
      db.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses configured durations for new clocks only", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    run({ type: "settings.durations", durations: { ...snap().durations, opening: 120 } });
    expect(p().floor!.durationMs).toBe(90_000);
    run({ type: "timer.start", target: "floor" });
    run({ type: "timer.end", target: "floor" });
    run({ type: "queue.recognize", queue: "opening" });
    expect(p().floor!.durationMs).toBe(120_000);
  });

  it("holds the speech during a point of information and yields what is left", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    run({ type: "timer.start", target: "floor" });
    tick(30);
    run({ type: "aside.open", kind: "poi", delegationId: byCode("ZEN") });
    tick(20);
    expect(remainingMs(p().floor!, now)).toBe(60_000);
    expect(remainingMs(p().aside!, now)).toBe(10_000);
    expect(() => run({ type: "queue.recognize", queue: "opening" })).toThrow(/question in hand/);
    run({ type: "aside.close" });
    run({ type: "speech.yield", to: "delegation", delegationId: byCode("BAS") });
    expect(p().floor).toMatchObject({ kind: "yield", delegationId: byCode("BAS"), durationMs: 60_000, status: "ready" });
  });
});

describe("motions, consultations, points and appeals", () => {
  const propose = (motion: "moderated" | "unmoderated" | "round_robin", extra = {}) => {
    run({ type: "motion.propose", motion, proposerId: byCode("ALD"), topic: "Orbital debris", ...extra });
    return p().motions.at(-1)!.id;
  };

  it("decides a motion on the eligibility captured when voting opened", () => {
    inOpeningSpeeches();
    const id = propose("moderated");
    run({ type: "motion.openVote", motionId: id });
    mark("ZEN", "absent");
    expect(p().motions[0]!.snapshot).toMatchObject({ eligible: 42, needed: 22 });
    expect(() => run({ type: "motion.record", motionId: id, votesFor: 40, votesAgainst: 3 })).toThrow(/eligible/);
    run({ type: "motion.record", motionId: id, votesFor: 21, votesAgainst: 5 });
    expect(p().motions[0]).toMatchObject({ status: "failed", tally: { votesFor: 21, votesAgainst: 5 } });
    expect(() => run({ type: "motion.record", motionId: id, votesFor: 30, votesAgainst: 0 })).toThrow(/disposed/);
  });

  it("interrupts for a consultation and resumes the previous business", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    const waiting = p().floor!;
    const id = propose("moderated", { totalSeconds: 300, speakerSeconds: 45 });
    run({ type: "motion.consensus", motionId: id });
    expect(p()).toMatchObject({ stage: "moderated", floor: null, block: { durationMs: 300_000 } });
    expect(() => run({ type: "stage.move", to: "lobbying" })).toThrow(/Close the consultation/);
    run({ type: "queue.add", queue: "consultation", delegationId: byCode("BAS") });
    run({ type: "queue.recognize", queue: "consultation" });
    run({ type: "timer.start", target: "floor" });
    expect(p().block!.status).toBe("running");
    expect(p().floor!.durationMs).toBe(45_000);
    run({ type: "consultation.close" });
    expect(p()).toMatchObject({ stage: "opening_speeches", floor: waiting, block: null, consultation: null });
  });

  it("calls a round robin in roll order", () => {
    inOpeningSpeeches(["ARV"]);
    run({ type: "motion.consensus", motionId: propose("round_robin") });
    expect(codes("consultation").slice(0, 3)).toEqual(["ALD", "BAS", "BEL"]);
  });

  it("hears a substantive point only after the speech", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    run({ type: "timer.start", target: "floor" });
    run({ type: "point.raise", point: "substantive", delegationId: byCode("ZEN"), note: "Factual error" });
    const { id, status } = p().points[0]!;
    expect(status).toBe("deferred");
    expect(() => run({ type: "point.hear", pointId: id })).toThrow(/after the speech/);
    run({ type: "timer.end", target: "floor" });
    run({ type: "point.hear", pointId: id });
    run({ type: "point.rule", pointId: id, outcome: "denied", ruling: "No error" });
    run({ type: "appeal.raise", pointId: id, delegationId: byCode("ZEN"), note: "" });
    run({ type: "appeal.decide", appealId: p().appeals[0]!.id, outcome: "ruling_stands" });
    expect(p().appeals[0]!.status).toBe("ruling_stands");
  });
});

describe("two Board members at once", () => {
  it("applies one of two actions taken on the same screen", () => {
    inOpeningSpeeches();
    const revision = snap().revision;
    execute(db, chair, revision, { type: "queue.recognize", queue: "opening" }, now);
    expect(() => execute(db, viceChair, revision, { type: "queue.recognize", queue: "opening" }, now)).toThrow(ConflictError);
    expect(p().queues.opening.filter((e) => e.status === "current")).toHaveLength(1);

    const next = snap().revision;
    execute(db, viceChair, next, { type: "timer.start", target: "floor" }, now);
    tick(10);
    expect(() => execute(db, chair, next, { type: "timer.start", target: "floor" }, now)).toThrow(ConflictError);
    expect(remainingMs(p().floor!, now)).toBe(80_000);
    expect(db.select().from(auditEvent).where(eq(auditEvent.action, "speaker.recognized")).all()).toHaveLength(1);
  });
});

describe("roster", () => {
  it("imports all or nothing and keeps removed delegations on file", () => {
    expect(() => run({ type: "roster.import", csv: "code,name\nNEW,New Land\nX,Bad" })).toThrow(ProceduralError);
    expect(snap().delegations).toHaveLength(42);
    run({ type: "roster.import", csv: "code,name,voting\nNEW,New Land,yes\nALD,Aldmere Republic,no" });
    expect(snap().delegations).toHaveLength(43);
    expect(snap().counts.registered).toBe(42);
    run({ type: "roster.remove", delegationId: byCode("NEW") });
    expect(snap().delegations.find((d) => d.code === "NEW")!.removed).toBe(true);
    expect(() => run({ type: "roster.add", code: "NEW", name: "Other", fullName: "", voting: true, position: 0 })).toThrow(/Restore/);
  });

  it("will not remove whoever has the floor, or mark an observer as voting", () => {
    inOpeningSpeeches();
    run({ type: "queue.recognize", queue: "opening" });
    expect(() => run({ type: "roster.remove", delegationId: byCode("ALD") })).toThrow(/has the floor/);
    run({ type: "roster.add", code: "OBS", name: "Observer", fullName: "", voting: false, position: 0 });
    expect(() => mark("OBS", "present_voting")).toThrow(/observer/);
  });
});

describe("raised motions and times set with them", () => {
  const raise = (motion: "moderated" | "unmoderated" | "lobbying" | "formal_debate" | "round_robin", extra = {}) => {
    run({ type: "motion.propose", motion, proposerId: byCode("ALD"), topic: motion, ...extra });
  };
  const waiting = () => p().motions.filter((m) => m.status === "proposed");
  const ready = () => {
    setup();
    run({ type: "session.open" });
    run({ type: "stage.move", to: "roll_call" });
    for (const d of snap().delegations) run({ type: "attendance.mark", delegationId: d.id, status: "present" });
    run({ type: "stage.move", to: "floor" });
  };

  it("queues them most disruptive first, longer before shorter, and lets the Board reorder", () => {
    ready();
    raise("moderated", { totalSeconds: 600, speakerSeconds: 60 });
    raise("unmoderated", { totalSeconds: 300 });
    raise("moderated", { totalSeconds: 900, speakerSeconds: 45 });
    raise("unmoderated", { totalSeconds: 600 });
    expect(waiting().map((m) => [m.type, m.totalSeconds])).toEqual([["unmoderated", 600], ["unmoderated", 300], ["moderated", 900], ["moderated", 600]]);
    run({ type: "motion.move", motionId: waiting()[1]!.id, by: -1 });
    expect(waiting()[0]!.totalSeconds).toBe(300);
  });

  it("drops the others once one carries, but not when one fails", () => {
    ready();
    raise("unmoderated", { totalSeconds: 300 });
    raise("moderated", { totalSeconds: 600, speakerSeconds: 60 });
    run({ type: "motion.openVote", motionId: waiting()[0]!.id });
    run({ type: "motion.record", motionId: p().motions.find((m) => m.status === "voting")!.id, votesFor: 1, votesAgainst: 30 });
    expect(waiting()).toHaveLength(1);
    raise("round_robin");
    run({ type: "motion.consensus", motionId: waiting()[0]!.id });
    expect(waiting()).toHaveLength(0);
    expect(p().motions.map((m) => m.status).sort()).toEqual(["consensus", "failed", "superseded"]);
  });

  it("uses the time raised with lobbying and formal debate", () => {
    ready();
    raise("lobbying", { totalSeconds: 1234 });
    run({ type: "motion.consensus", motionId: waiting()[0]!.id });
    expect(p().block!.durationMs).toBe(1_234_000);
    raise("formal_debate", { times: { main_submitter: 200, co_submitter: 100, for_against: 50 } });
    run({ type: "motion.consensus", motionId: waiting()[0]!.id });
    run({ type: "queue.add", queue: "debate", delegationId: byCode("BAS"), role: "against" });
    run({ type: "queue.recognize", queue: "debate" });
    expect(p().floor!.durationMs).toBe(50_000);
    run({ type: "times.set", key: "for_against", seconds: 75 });
    expect(p().floor!.durationMs).toBe(75_000);
  });
});
