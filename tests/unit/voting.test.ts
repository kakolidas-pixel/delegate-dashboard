import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { autoScene, project } from "@/lib/display/project";
import { SceneRequest } from "@/lib/display/scenes";
import { oneThird, simpleMajority, specialMajority } from "@/lib/majority";
import type { Command } from "@/lib/procedure/commands";
import { abstentionLimit, aggregateLimitation, ballotRefusal, captureElectorate, checkCounts, countBallots, passes } from "@/lib/voting/rules";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { auditEvent, delegation, documentVersion, resolutionState, vote } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { runWorker } from "@/server/documents/queue";
import { claimNext, executeDocument, finishExtraction, getDocument, submitDocument } from "@/server/documents/service";
import { boardLedger, executeAmendment } from "@/server/legislation/board";
import { submitAmendment } from "@/server/portal/amendments";
import { executePortal, readControls } from "@/server/portal/controls";
import { portalState, resolutionView } from "@/server/portal/delegate";
import { execute, getSnapshot } from "@/server/proceedings";
import { castBallot } from "@/server/voting/ballot";
import { executeVote, voteBoard, type VoteCommand } from "@/server/voting/service";
import { DRAFT, textPdf } from "../fixtures/pdf";

const chair = { id: 1, name: "Chair" };
const second = { id: 2, name: "Vice-Chair" };
const NOW = 1_800_000_000_000;

// ---- The pure rules ----

const room = (present: number, registered = present, presentAndVoting = 0) =>
  Array.from({ length: registered }, (_, i) => ({
    id: i + 1,
    voting: true,
    attendance: i < presentAndVoting ? ("present_voting" as const) : i < present ? ("present" as const) : ("absent" as const),
  }));

describe("thresholds", () => {
  it.each([[1, 1, 1], [2, 2, 2], [3, 2, 2], [4, 3, 3], [6, 4, 4], [7, 4, 5], [38, 20, 26], [39, 20, 26], [41, 21, 28], [42, 22, 28]])(
    "for %i eligible: simple %i, special %i",
    (n, simple, special) => {
      expect(captureElectorate(room(n), "procedural", 1, NOW).needed).toBe(simple);
      expect(captureElectorate(room(n), "amendment", 1, NOW).needed).toBe(simple);
      expect(captureElectorate(room(n), "resolution", 1, NOW).needed).toBe(special);
      expect([simpleMajority(n), specialMajority(n)]).toEqual([simple, special]);
    },
  );

  it.each(["procedural", "amendment", "resolution"] as const)("carries a %s vote at the threshold and not one short", (category) => {
    const e = captureElectorate(room(9), category, 1, NOW);
    const of = (n: number) => ({ for: n, against: 0, abstain: 0, invalid: 0 });
    expect(passes(of(e.needed), e)).toBe(true);
    expect(passes(of(e.needed - 1), e)).toBe(false);
  });

  it("keeps the denominator at the electorate: missing ballots and abstentions do not shrink it", () => {
    const e = captureElectorate(room(9), "resolution", 1, NOW);
    const tally = countBallots([...Array(5).fill({ choice: "for" }), ...Array(2).fill({ choice: "abstain" })], e);
    expect(tally).toEqual({ for: 5, against: 0, abstain: 2, invalid: 0, missing: 2 });
    expect(passes(tally, e)).toBe(false);
  });

  it("refuses zero voters", () => {
    expect(() => captureElectorate([], "procedural", 1, NOW)).toThrow("No voting delegations are present.");
    expect(() => captureElectorate(room(0, 10), "resolution", 1, NOW)).toThrow("No voting delegations are present.");
    expect(captureElectorate(room(5, 10), "resolution", 1, NOW).eligible).toHaveLength(5);
    expect(captureElectorate(room(6, 10), "resolution", 1, NOW).eligible).toHaveLength(6);
    // Observers are not eligible.
    expect(() => captureElectorate([{ id: 1, voting: false, attendance: "present" }], "procedural", 1, NOW)).toThrow("No voting delegations are present.");
  });

  it("applies abstention restrictions by category and posture", () => {
    const e = captureElectorate(room(5, 5, 2), "resolution", 1, NOW);
    expect(abstentionLimit("resolution", e)).toBe(3);
    expect(abstentionLimit("procedural", e)).toBe(0);
    expect(ballotRefusal("resolution", e, 1, "abstain")).toMatch("present and voting");
    expect(ballotRefusal("resolution", e, 3, "abstain")).toBeNull();
    expect(ballotRefusal("procedural", e, 3, "abstain")).toMatch("no abstentions");
    expect(ballotRefusal("resolution", e, 99, "for")).toMatch("not eligible");
  });

  it("validates a count of totals and says what it cannot check", () => {
    const e = captureElectorate(room(5, 5, 2), "amendment", 1, NOW);
    const count = (f: number, a: number, ab = 0, inv = 0) => () => checkCounts("amendment", e, { for: f, against: a, abstain: ab, invalid: inv });
    expect(count(3, 2, 1)).toThrow("Only 5");
    expect(count(0, 0, 4)).toThrow("Only 3 delegations may abstain");
    expect(count(-1, 0)).toThrow("whole numbers");
    expect(count(1.5, 0)).toThrow("whole numbers");
    expect(count(2, 1, 1)()).toMatchObject({ missing: 1 });
    expect(() => checkCounts("procedural", e, { for: 1, against: 0, abstain: 1, invalid: 0 })).toThrow("no abstentions");
    expect(aggregateLimitation("amendment", e)).toMatch("2 delegations are present and voting");
    expect(oneThird(5)).toBe(2);
  });
});

// ---- The committee record ----

let dir: string;
let pages: Awaited<ReturnType<typeof runWorker>>;
let db: Db;
let resolutionId: number;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "secretariat-voting-"));
  process.env.DOCUMENTS_PATH = dir;
  writeFileSync(join(dir, "input.pdf"), textPdf(DRAFT));
  pages = await runWorker(join(dir, "input.pdf"));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const snap = () => getSnapshot(db, NOW);
const run = (command: Command, actor = chair) => execute(db, actor, snap().revision, command, NOW);
const cmd = (command: VoteCommand, actor = chair) => executeVote(db, actor, command, NOW);
const board = () => voteBoard(db, NOW);
const active = () => board().active!;
const act = () => ({ voteId: active().id, expectedRevision: active().revision });
const resolution = () => board().resolutions.find((r) => r.id === resolutionId)!;
const byCode = (code: string) => snap().delegations.find((d) => d.code === code)!.id;
const who = (code: string) => db.select().from(delegation).where(eq(delegation.code, code)).get()!;
const mark = (code: string, status: "present" | "present_voting" | "absent") => run({ type: "attendance.mark", delegationId: byCode(code), status });
const control = (name: "portal" | "ballot" | "amendments") => executePortal(db, chair, { type: "control", control: name, open: true, expectedRevision: readControls(db).revision });
const step = (to: Extract<Command, { type: "debate.step" }>["step"]) => run({ type: "debate.step", step: to });
const toVote = () => {
  run({ type: "debate.open", documentId: resolutionId });
  step("voting");
};
const openFinal = (method: "physical_aggregate" | "physical_individual" | "digital" = "physical_aggregate", visibility: "secret" | "board" | "public" = "board") =>
  cmd({ type: "resolution.vote", documentId: resolutionId, method, visibility });
const count = (f: number, a: number, ab = 0) => {
  cmd({ type: "vote.count", ...act(), for: f, against: a, abstentions: ab });
};
const confirm = () => cmd({ type: "vote.confirm", ...act() });
const actions = () => db.select().from(auditEvent).all().map((a) => a.action);
const scene = () => project(snap(), { internetPolicy: "unstated" }, SceneRequest.parse({ scene: autoScene(snap()) }), NOW).content;

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  run({ type: "session.open" });
  run({ type: "stage.move", to: "roll_call" });
  for (const d of getSnapshot(db).delegations) run({ type: "attendance.mark", delegationId: d.id, status: "present" });
  run({ type: "stage.move", to: "lobbying" });
  resolutionId = submitDocument(db, chair, { name: "draft.pdf", type: "application/pdf", data: textPdf(DRAFT) }, 1);
  claimNext(db);
  finishExtraction(db, resolutionId, pages);
  executeDocument(db, chair, resolutionId, { type: "approve", confirmed: true, expectedRevision: getDocument(db, resolutionId).revision });
});

describe("formal debate", () => {
  it("lists the submitters from the verified resolution and keeps the sides separate", () => {
    run({ type: "debate.open", documentId: resolutionId });
    const queue = () => snap().proceedings.queues.debate;
    const content = getDocument(db, resolutionId).versions.at(-1)!.content;
    expect(queue().map((e) => [e.delegationId, e.role])).toEqual([
      ...content.mainSubmitters.map((p) => [p.delegationId, "main_submitter"]),
      ...content.coSubmitters.map((p) => [p.delegationId, "co_submitter"]),
    ]);
    expect(snap().proceedings).toMatchObject({ stage: "formal_debate", debate: { documentId: resolutionId, step: "introduction" } });
    expect(scene()).toMatchObject({ kind: "resolution_intro" });

    step("presentation");
    expect(scene()).toMatchObject({ kind: "original_pdf", src: `/api/documents/${resolutionId}/file` });

    step("main_speech");
    run({ type: "queue.recognize", queue: "debate" });
    expect(scene()).toMatchObject({ kind: "main_submitter" });
    run({ type: "timer.start", target: "floor" });
    expect(() => step("co_speeches")).toThrow("End the current speech");
    run({ type: "aside.open", kind: "contention", delegationId: byCode("WES") });
    expect(scene()).toMatchObject({ kind: "questions", label: "Contention" });
    run({ type: "aside.close" });
    run({ type: "timer.end", target: "floor" });

    step("co_speeches");
    run({ type: "queue.recognize", queue: "debate" });
    expect(scene()).toMatchObject({ kind: "co_submitters" });

    step("for_against");
    for (const [code, role] of [["TAL", "for"], ["TOR", "for"], ["UMB", "against"]] as const) run({ type: "queue.add", queue: "debate", delegationId: byCode(code), role });
    const speak = () => {
      run({ type: "queue.recognize", queue: "debate" });
      const who = snap().proceedings.floor!.delegationId;
      expect(scene()).toMatchObject({ kind: "for_against" });
      run({ type: "timer.start", target: "floor" });
      run({ type: "timer.end", target: "floor" });
      return who;
    };
    // The sides alternate while both have someone waiting.
    expect([speak(), speak(), speak()]).toEqual([byCode("TAL"), byCode("UMB"), byCode("TOR")]);
    expect(scene()).toMatchObject({ kind: "for_against" });
  });

  it("orders each side within itself and lets the Board go back", () => {
    run({ type: "debate.open", documentId: resolutionId });
    step("for_against");
    for (const [code, role] of [["TAL", "for"], ["UMB", "against"], ["TOR", "for"]] as const) run({ type: "queue.add", queue: "debate", delegationId: byCode(code), role });
    const entry = snap().proceedings.queues.debate.find((e) => e.delegationId === byCode("TOR"))!;
    run({ type: "queue.move", queue: "debate", entryId: entry.id, by: -1 });
    expect(snap().proceedings.queues.debate.filter((e) => e.role === "for").map((e) => e.delegationId)).toEqual([byCode("TOR"), byCode("TAL")]);
    step("voting");
    step("deliberation");
    expect(snap().proceedings.stage).toBe("amendments");
    step("introduction");
    expect(snap().proceedings.stage).toBe("formal_debate");
    run({ type: "debate.close" });
    expect(snap().proceedings.queues.debate).toEqual([]);
    run({ type: "debate.open", documentId: resolutionId });
    expect(snap().proceedings.queues.debate.filter((e) => e.role === "for")).toHaveLength(2);
  });

  it("will not call disposition before there is one", () => {
    run({ type: "debate.open", documentId: resolutionId });
    expect(() => step("disposition")).toThrow("has not been disposed");
  });
});

describe("the final vote", () => {
  beforeEach(toVote);

  it("needs two thirds of the eligible, counted in the room, and a confirmation", () => {
    openFinal();
    expect(active()).toMatchObject({ eligible: 42, needed: 28, status: "open", majority: "Two-thirds majority" });
    expect(active().limitation).toMatch("Only totals");
    expect(scene()).toMatchObject({ kind: "voting", needed: 28 });
    expect(() => confirm()).toThrow("Close the ballot first");
    count(27, 10, 3);
    expect(active()).toMatchObject({ status: "closed", tally: { for: 27, against: 10, abstain: 3, missing: 2, invalid: 0 } });
    // Nothing has taken effect or been published yet.
    expect(resolution().disposition).toBeNull();
    expect(snap().votes.decided).toEqual([]);
    confirm();
    expect(resolution().disposition).toBe("rejected");
    expect(board().record[0]).toMatchObject({ category: "resolution", passed: false, eligible: 42, needed: 28, confirmedBy: "Chair" });
    expect(snap().proceedings).toMatchObject({ stage: "formal_debate", debate: { step: "disposition" } });
    expect(scene().kind).toBe("opening");
    const result = project(snap(), { internetPolicy: "unstated" }, SceneRequest.parse({ scene: "result", params: { voteId: board().record[0]!.id } }), NOW).content;
    expect(result).toMatchObject({ kind: "result", outcome: "The resolution is not adopted", votesFor: 27, needed: 28 });
  });

  it("adopts at the threshold, keeps the final working text and closes all further business", () => {
    openFinal();
    count(28, 14);
    confirm();
    const state = db.select().from(resolutionState).get()!;
    expect(state).toMatchObject({ disposition: "adopted", finalVersion: 1, disposedBy: "Chair" });
    expect(db.select().from(documentVersion).all()).toHaveLength(1);
    expect(() => step("voting")).toThrow("not voted on again");
    run({ type: "debate.close" });
    expect(() => run({ type: "debate.open", documentId: resolutionId })).toThrow("cannot be debated again");
    expect(() => executeAmendment(db, chair, { type: "window.open", documentId: resolutionId, minutes: 5 }, NOW)).toThrow("adopted");
    expect(() => db.$client.exec(`UPDATE resolution_state SET disposition = 'rejected'`)).toThrow();
    control("portal");
    expect(resolutionView(db, who("ALD"), resolutionId, NOW).disposition).toBe("adopted");
  });

  it("records consensus without any numbers", () => {
    cmd({ type: "resolution.consensus", documentId: resolutionId });
    expect(resolution().disposition).toBe("adopted");
    expect(board().record[0]).toMatchObject({ method: "consensus", tally: null, ballots: [], passed: true, eligible: 42 });
    expect(snap().votes.decided[0]).toMatchObject({ outcome: "Adopted by consensus", votesFor: null, votesAgainst: null });
  });

  it("keeps the electorate when attendance changes", () => {
    openFinal("physical_individual");
    for (const code of ["ZEN", "WES", "VEL"]) mark(code, "absent");
    expect(active()).toMatchObject({ eligible: 42, needed: 28 });
    expect(active().electorate.find((v) => v.name === "Zenobia")).toMatchObject({ left: true });
    cmd({ type: "vote.record", voteId: active().id, delegationId: byCode("ZEN"), choice: "for" });
    expect(() => db.$client.exec(`UPDATE vote SET electorate = '{}'`)).toThrow("fixed when it opens");
  });

  it("does not make a late arrival eligible", () => {
    cmd({ type: "vote.cancel", ...(openFinal("physical_individual"), act()) });
    mark("ZEN", "absent");
    openFinal("physical_individual");
    mark("ZEN", "present");
    expect(active().eligible).toBe(41);
    expect(() => cmd({ type: "vote.record", voteId: active().id, delegationId: byCode("ZEN"), choice: "for" })).toThrow("not eligible");
  });

  it("lets nothing carry when all voting delegations leave before the ballot closes", () => {
    openFinal();
    for (const d of snap().delegations) mark(d.code, "absent");
    count(30, 0);
    expect(active().quorate).toBe(false);
    expect(() => confirm()).toThrow("Quorum was lost");
    cmd({ type: "vote.cancel", ...act() });
    expect(() => openFinal()).toThrow("No voting delegations are present.");
    expect(resolution().disposition).toBeNull();
  });

  it("records delegation by delegation, telling missing from abstaining", () => {
    cmd({ type: "vote.cancel", ...(openFinal(), act()) });
    mark("ALD", "present_voting");
    openFinal("physical_individual");
    const record = (code: string, choice: "for" | "against" | "abstain" | "invalid" | null) => cmd({ type: "vote.record", voteId: active().id, delegationId: byCode(code), choice });
    expect(() => record("ALD", "abstain")).toThrow("present and voting");
    record("ALD", "for");
    record("ARV", "abstain");
    record("BAS", "invalid");
    record("BEL", "against");
    record("BEL", "for");
    record("BRI", "against");
    record("BRI", null);
    cmd({ type: "vote.close", ...act() });
    expect(active().tally).toEqual({ for: 2, against: 0, abstain: 1, invalid: 1, missing: 38 });
    expect(() => record("CAL", "for")).toThrow("closed");
    expect(() => db.$client.exec(`DELETE FROM vote_ballot`)).toThrow();
  });

  it("lets only one of two members close and confirm", () => {
    openFinal("physical_individual");
    const seen = act();
    cmd({ type: "vote.close", ...seen });
    expect(() => cmd({ type: "vote.close", ...seen }, second)).toThrow("changed before your action");
    const closed = act();
    cmd({ type: "vote.confirm", ...closed }, second);
    expect(() => cmd({ type: "vote.confirm", ...closed })).toThrow("already been confirmed");
    expect(actions().filter((a) => a === "vote.confirmed")).toHaveLength(1);
    expect(() => db.$client.exec(`UPDATE vote SET passed = 1`)).toThrow("not changed");
    expect(() => db.$client.exec(`DELETE FROM vote`)).toThrow("never deleted");
  });

  it("holds other business while a vote is in hand", () => {
    openFinal();
    expect(() => run({ type: "stage.move", to: "formal_debate" })).toThrow("vote is in hand");
    expect(() => step("integrity")).toThrow("vote is in hand");
    expect(() => openFinal()).toThrow("Another vote");
    expect(() => cmd({ type: "resolution.withdraw", documentId: resolutionId, reason: "The submitters ask." })).toThrow("vote is in hand");
  });

  it("cancels an unconfirmed vote at adjournment", () => {
    openFinal();
    run({ type: "session.adjourn" });
    expect(board().active).toBeNull();
    expect(board().record[0]!.status).toBe("cancelled");
  });

  it("records withdrawal as its own disposition", () => {
    cmd({ type: "resolution.withdraw", documentId: resolutionId, reason: "The submitters ask." });
    expect(resolution().disposition).toBe("withdrawn");
    expect(() => openFinal()).toThrow("withdrawn");
  });
});

describe("digital ballots", () => {
  const cast = (code: string, choice: "for" | "against" | "abstain") => castBallot(db, who(code), { voteId: active().id, choice }, NOW);
  const openDigital = (visibility: "secret" | "board" | "public" = "board") => {
    toVote();
    control("portal");
    control("ballot");
    openFinal("digital", visibility);
  };

  it("needs the portal and ballots open", () => {
    toVote();
    openFinal("digital");
    expect(() => cast("ALD", "for")).toThrow("Portal is closed");
    control("portal");
    expect(() => cast("ALD", "for")).toThrow("not opened ballots");
    expect(portalState(db, who("ALD"), NOW).ballot).toBeNull();
  });

  it("takes one ballot per delegation and publishes no running total", () => {
    openDigital();
    expect(portalState(db, who("ALD"), NOW).ballot).toMatchObject({ cast: false, choice: null, mayAbstain: true });
    cast("ALD", "for");
    cast("ALD", "for");
    expect(() => cast("ALD", "against")).toThrow("already voted");
    expect(portalState(db, who("ALD"), NOW).ballot).toMatchObject({ cast: true, choice: "for" });
    expect(active()).toMatchObject({ received: 1, tally: null });
    // Not even the Board sees a choice before the ballot closes.
    expect(active().electorate.every((v) => v.choice === null)).toBe(true);
    expect(JSON.stringify(snap().votes)).not.toMatch(/votesFor|"for"/);
    expect(scene()).not.toHaveProperty("votesFor");
    cmd({ type: "vote.close", ...act() });
    expect(() => cast("ARV", "for")).toThrow("not open");
    expect(active().tally).toMatchObject({ for: 1, missing: 41 });
    expect(() => db.$client.exec(`UPDATE vote_ballot SET choice = 'against'`)).toThrow();
  });

  it("enforces present and voting, and ineligibility", () => {
    mark("ALD", "present_voting");
    mark("ZEN", "absent");
    openDigital();
    expect(portalState(db, who("ALD"), NOW).ballot!.mayAbstain).toBe(false);
    expect(() => cast("ALD", "abstain")).toThrow("present and voting");
    expect(portalState(db, who("ZEN"), NOW).ballot).toBeNull();
    expect(() => cast("ZEN", "for")).toThrow("not eligible");
  });

  it("keeps a secret ballot secret, from the Board and from the history", () => {
    openDigital("secret");
    cast("ALD", "against");
    expect(portalState(db, who("ALD"), NOW).ballot).toMatchObject({ cast: true, choice: null });
    cmd({ type: "vote.close", ...act() });
    expect(active().electorate.every((v) => v.choice === null)).toBe(true);
    confirm();
    expect(board().record[0]!.ballots).toEqual([]);
    expect(snap().votes.decided[0]!.roll).toEqual([]);
    const history = db.select().from(auditEvent).all().filter((a) => a.action.startsWith("vote."));
    expect(history.map((h) => h.detail ?? "").join()).not.toContain('"choice"');
  });

  it("shows each ballot with the result only where the Board chose that", () => {
    openDigital("public");
    cast("ALD", "for");
    cmd({ type: "vote.close", ...act() });
    expect(snap().votes.decided).toEqual([]);
    confirm();
    expect(snap().votes.decided[0]!.roll).toEqual([{ code: "ALD", choice: "For" }]);
  });

  it("cannot change how the vote is taken once a ballot is in", () => {
    openDigital();
    cast("ALD", "for");
    expect(() => cmd({ type: "vote.configure", ...act(), method: "physical_aggregate", visibility: "board" })).toThrow("already in");
  });
});

describe("motions and amendments use the same vote record", () => {
  it("records a motion vote with no abstentions, by count or by ballot", () => {
    run({ type: "stage.move", to: "floor" });
    const propose = () => {
      run({ type: "motion.propose", motion: "other", proposerId: byCode("ALD"), topic: "Recess" });
      const id = snap().proceedings.motions.findLast((m) => m.status === "proposed")!.id;
      run({ type: "motion.openVote", motionId: id });
      return id;
    };
    run({ type: "motion.record", motionId: propose(), votesFor: 22, votesAgainst: 3 });
    expect(board().record[0]).toMatchObject({ category: "procedural", passed: true, eligible: 42, needed: 22, tally: { for: 22, against: 3, abstain: 0, missing: 17 } });

    const id = propose();
    expect(() => cmd({ type: "vote.count", ...act(), for: 1, against: 1, abstentions: 1 })).toThrow("no abstentions");
    cmd({ type: "vote.configure", ...act(), method: "physical_individual", visibility: "board" });
    expect(() => run({ type: "motion.record", motionId: id, votesFor: 40, votesAgainst: 0 })).toThrow("ballot panel");
    cmd({ type: "vote.record", voteId: active().id, delegationId: byCode("ALD"), choice: "for" });
    cmd({ type: "vote.close", ...act() });
    confirm();
    expect(snap().proceedings.motions.find((m) => m.id === id)).toMatchObject({ status: "failed", tally: { votesFor: 1, votesAgainst: 0 } });

    const third = propose();
    cmd({ type: "vote.cancel", ...act() });
    expect(snap().proceedings.motions.find((m) => m.id === third)!.status).toBe("proposed");
  });

  it("decides an amendment from its ballots", () => {
    control("portal");
    control("amendments");
    executeAmendment(db, chair, { type: "window.open", documentId: resolutionId, minutes: 60 }, NOW);
    const content = getDocument(db, resolutionId).versions.at(-1)!.content;
    submitAmendment(db, who("BAS"), { requestKey: "00000000-0000-4000-8000-000000000001", documentId: resolutionId, baseVersion: 1, operation: "replace", clauseId: content.operative[0]!.id, range: null, position: null, proposedText: "Decides otherwise.", justification: "Because." }, NOW);
    const item = () => boardLedger(db, NOW).resolutions[0]!.amendments[0]!;
    const one = () => ({ amendmentId: item().id, expectedRevision: item().revision });
    const amend = (c: Parameters<typeof executeAmendment>[2]) => executeAmendment(db, chair, c, NOW);
    amend({ type: "admit", ...one() });
    run({ type: "debate.open", documentId: resolutionId });
    executeAmendment(db, chair, { type: "window.close", documentId: resolutionId, expectedRevision: resolution().window!.revision }, NOW);
    expect(() => {
      step("voting");
      openFinal();
    }).toThrow("still to be disposed of");
    step("deliberation");
    amend({ type: "present", ...one() });
    amend({ type: "classify", classification: "substantive", ...one() });
    amend({ type: "vote.open", ...one() });
    cmd({ type: "vote.configure", ...act(), method: "digital", visibility: "board" });
    control("ballot");
    for (const d of snap().delegations.slice(0, 22)) castBallot(db, who(d.code), { voteId: active().id, choice: "for" }, NOW);
    expect(() => amend({ type: "decide", ...one(), expectedVersion: 1, votes: { for: 0, against: 40, abstentions: 0 } })).toThrow("ballot panel");
    cmd({ type: "vote.close", ...act() });
    confirm();
    expect(item()).toMatchObject({ outcome: "adopted", adoptedVersion: 2, tally: { votesFor: 22, needed: 22 } });
    expect(board().record[0]).toMatchObject({ category: "amendment", passed: true });
    expect(resolution().version).toBe(2);
  });

  it("never puts a scrapped resolution to a final vote", () => {
    const content = getDocument(db, resolutionId).versions.at(-1)!.content;
    control("portal");
    control("amendments");
    executeAmendment(db, chair, { type: "window.open", documentId: resolutionId, minutes: 60 }, NOW);
    const propose = (at: number, key: number) =>
      submitAmendment(db, who("BAS"), { requestKey: `00000000-0000-4000-8000-00000000000${key}`, documentId: resolutionId, baseVersion: 1, operation: "replace", clauseId: content.operative[at]!.id, range: null, position: null, proposedText: `Decides ${key}.`, justification: "Because." }, NOW);
    propose(0, 1);
    propose(1, 2);
    const amend = (c: Parameters<typeof executeAmendment>[2]) => executeAmendment(db, chair, c, NOW);
    const item = (i: number) => boardLedger(db, NOW).resolutions[0]!.amendments.find((a) => a.number === i)!;
    const one = (i: number) => ({ amendmentId: item(i).id, expectedRevision: item(i).revision });
    for (const i of [1, 2]) amend({ type: "admit", ...one(i) });
    run({ type: "debate.open", documentId: resolutionId });
    step("deliberation");
    for (const i of [1, 2]) {
      amend({ type: "present", ...one(i) });
      amend({ type: "classify", classification: "substantive", ...one(i) });
      amend({ type: "decide", ...one(i), expectedVersion: resolution().version, consensus: true });
    }
    // A consensus adoption records no counts.
    expect(item(1).tally).toMatchObject({ consensus: true, votesFor: null });
    expect(() => step("voting")).toThrow("cannot go to a final vote");
    expect(() => run({ type: "stage.move", to: "voting" })).toThrow("cannot go to a final vote");
    step("integrity");
    amend({ type: "scrap.declare", documentId: resolutionId, expectedRevision: boardLedger(db, NOW).resolutions[0]!.state.revision });
    expect(resolution().disposition).toBe("scrapped");
    expect(snap().proceedings.debate!.step).toBe("disposition");
    expect(() => step("voting")).toThrow("scrapped");
    expect(() => openFinal()).toThrow(/scrapped|final voting/);
    expect(() => cmd({ type: "resolution.consensus", documentId: resolutionId })).toThrow(/scrapped|final voting/);
    expect(() => cmd({ type: "resolution.withdraw", documentId: resolutionId, reason: "Too late." })).toThrow("already been disposed");
    expect(db.select().from(vote).all().filter((v) => v.category === "resolution")).toEqual([]);
  });
});
