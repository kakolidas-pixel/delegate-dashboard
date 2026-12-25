import { defaultSettings } from "@/lib/ai";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { wholeText, type AmendmentSubmission } from "@/lib/amendment";
import { analyse, changeMarkers, normalise, suggestOrder, type Proposal } from "@/lib/legislation/analysis";
import { applyChange, findIn, type Change } from "@/lib/legislation/apply";
import { assessIntegrity } from "@/lib/legislation/integrity";
import { oneThird } from "@/lib/majority";
import type { Clause, Resolution } from "@/lib/resolution/types";
import type { AiProvider } from "@/server/ai/provider";
import { runNext } from "@/server/ai/queue";
import { executeAi, suggestions } from "@/server/ai/service";
import { readAiSettings, writeAiSettings } from "@/server/ai/settings";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { amendment, auditEvent, delegation, documentVersion } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { getProgramme } from "@/server/display";
import { runWorker } from "@/server/documents/queue";
import { claimNext, executeDocument, finishExtraction, getDocument, submitDocument } from "@/server/documents/service";
import { boardLedger, executeAmendment, type AmendmentCommand, type DeskAmendment } from "@/server/legislation/board";
import { submitAmendment } from "@/server/portal/amendments";
import { executePortal, readControls } from "@/server/portal/controls";
import { execute, getSnapshot } from "@/server/proceedings";
import { DRAFT, textPdf } from "../fixtures/pdf";

// ---- The pure rules ----

const clause = (id: string, label: string, text: string, children: Clause[] = []): Clause => ({ id, label, text, source: [], children });
const text = (n: number): Resolution => ({
  title: "Draft",
  preamble: [clause("p1", "", "Recalling the peaceful uses of outer space,")],
  operative: Array.from({ length: n }, (_, i) => clause(`o${i + 1}`, `${i + 1}.`, `Invites Member States to take measure ${i + 1};`)),
}) as Resolution;

const change = (targetId: string, over: Partial<Change> = {}): Change => ({
  operation: "replace",
  targetId,
  rangeStart: null,
  rangeEnd: null,
  position: null,
  originalText: "",
  proposedText: "Decides otherwise;",
  ...over,
});
/** A change quoting what the text says now, over the whole clause or the given words. */
function against(content: Resolution, targetId: string, over: Partial<Change> = {}, words?: string): Change {
  const found = findIn(content, targetId)!.clause;
  const start = words === undefined ? null : found.text.indexOf(words);
  return change(targetId, {
    rangeStart: start,
    rangeEnd: start === null ? null : start + words!.length,
    originalText: words ?? wholeText(found),
    ...over,
  });
}
const applied = (content: Resolution, c: Change) => {
  const out = applyChange(content, c);
  if ("error" in out) throw new Error(out.error);
  return out;
};
const proposals = (...changes: Change[]): Proposal[] => changes.map((c, i) => ({ ...c, id: i + 1, number: i + 1 }));

describe("duplicates", () => {
  const content = text(3);
  it("sets aside spacing, case, quotation marks and the closing mark", () => {
    const [a, b] = [against(content, "o1", { proposedText: "Urges “all” States to act;" }), against(content, "o1", { proposedText: 'urges  "all" states to act.' })];
    expect(analyse(content, proposals(a, b))).toMatchObject([{ type: "identical" }]);
    expect(normalise(a.proposedText)).toBe(normalise(b.proposedText));
  });

  it("does not call a one-word difference identical", () => {
    const [a, b] = [against(content, "o1", { proposedText: "Urges all States to act;" }), against(content, "o1", { proposedText: "Urges all States not to act;" })];
    expect(analyse(content, proposals(a, b)).map((f) => f.type)).toEqual(["conflict"]);
    expect(changeMarkers({ ...a, originalText: a.proposedText, proposedText: b.proposedText })).toMatchObject([{ kind: "negation", added: ["not"] }]);
  });

  it("flags obligation, discretion, scope, exception and condition words", () => {
    const kinds = (from: string, to: string) => changeMarkers({ operation: "replace", position: null, originalText: from, proposedText: to }).map((m) => m.kind);
    expect(kinds("States may report.", "States shall report.")).toEqual(["obligation", "discretion"]);
    expect(kinds("All operators report.", "Some operators report, except military ones, if asked.")).toEqual(["scope", "exception", "condition"]);
  });
});

describe("overlapping replacements", () => {
  const content = text(2);
  const words = (w: string, proposedText: string) => against(content, "o1", { proposedText }, w);

  it("are a conflict only where the words are shared", () => {
    expect(analyse(content, proposals(words("Member States", "all States"), words("States to take", "States to adopt")))).toMatchObject([{ type: "conflict" }]);
    expect(analyse(content, proposals(words("Invites", "Urges"), words("measure", "step")))).toMatchObject([{ type: "shared_target" }]);
  });

  it("refuse the second once the first has been applied, wherever the words have gone", () => {
    const [a, b] = [words("Member States", "all States"), words("States to take", "States to adopt")];
    expect(applyChange(applied(content, a).resolution, b)).toHaveProperty("error");
  });

  it("leave the original untouched", () => {
    const before = structuredClone(content);
    applied(content, words("Invites", "Urges"));
    expect(content).toEqual(before);
  });
});

describe("deleted clauses and renumbering", () => {
  const content = text(4);

  it("renumbers what follows and keeps every identifier", () => {
    const out = applied(content, against(content, "o2", { operation: "delete", proposedText: "" }));
    expect(out.resolution.operative.map((c) => [c.id, c.label])).toEqual([["o1", "1."], ["o3", "2."], ["o4", "3."]]);
    expect(out.affectedClauseId).toBe("o2");
    expect(assessIntegrity(content, out.resolution, [{ affectedClauseId: "o2", classification: "substantive" }]).affected).toEqual(["o2"]);
  });

  it("gives a new clause a new identifier and counts nothing for it", () => {
    const out = applied(content, change("o1", { operation: "insert", position: "after", originalText: wholeText(content.operative[0]!), proposedText: "Decides to meet;" }));
    expect(out.resolution.operative.map((c) => c.label)).toEqual(["1.", "2.", "3.", "4.", "5."]);
    expect(out.resolution.operative[1]!.id).toBe(out.insertedId);
    expect(["o1", "o2", "o3", "o4"]).not.toContain(out.insertedId);
    expect(out.affectedClauseId).toBeNull();
    // A later proposal against a renumbered clause still finds it by identity.
    expect(applied(out.resolution, against(content, "o3", { proposedText: "Decides;" })).resolution.operative[3]!.id).toBe("o3");
  });

  it("counts a new subclause against the clause that holds it, and a preamble change not at all", () => {
    const sub = applied(content, change("o1", { operation: "insert", position: "sub", originalText: wholeText(content.operative[0]!), proposedText: "annually;" }));
    expect(sub.affectedClauseId).toBe("o1");
    expect(applied(content, against(content, "p1", { proposedText: "Noting," })).affectedClauseId).toBeNull();
  });

  it("warns that a deletion would leave other proposals nothing to act on", () => {
    const found = analyse(content, proposals(against(content, "o1", { operation: "delete", proposedText: "" }), against(content, "o1", { proposedText: "Urges" }, "Invites")));
    expect(found[0]).toMatchObject({ type: "dependency", moot: { by: 1, falls: 2 } });
    const order = suggestOrder(content, proposals(against(content, "o1", { proposedText: "Urges" }, "Invites"), against(content, "o1", { operation: "delete", proposedText: "" })));
    expect(order.map((o) => o.id)).toEqual([2, 1]);
  });
});

describe("the integrity threshold", () => {
  const hit = (ids: string[], classification: "technical" | "substantive" = "substantive") => ids.map((affectedClauseId) => ({ affectedClauseId, classification }));
  const rewritten = (content: Resolution, ids: string[]) => ids.reduce((r, id) => applied(r, against(r, id, { proposedText: `Decides ${id};` })).resolution, content);

  it.each([[1, 1], [2, 1], [3, 1], [4, 2], [6, 2], [7, 3], [9, 3], [10, 4]])("is exact for %i original operative clauses", (n, threshold) => {
    const content = text(n);
    const ids = content.operative.map((c) => c.id);
    expect(oneThird(n)).toBe(threshold);
    const below = ids.slice(0, threshold - 1);
    const at = ids.slice(0, threshold);
    expect(assessIntegrity(content, rewritten(content, below), hit(below)).state).toBe("clear");
    expect(assessIntegrity(content, rewritten(content, at), hit(at))).toMatchObject({ threshold, operative: n, state: "reached" });
  });

  it("counts a clause amended repeatedly once", () => {
    const content = text(6);
    expect(assessIntegrity(content, rewritten(content, ["o1"]), hit(["o1", "o1", "o1"]))).toMatchObject({ affected: ["o1"], state: "clear" });
  });

  it("excludes technical amendments and clauses that were not in the registered text", () => {
    const content = text(3);
    expect(assessIntegrity(content, rewritten(content, ["o1"]), hit(["o1"], "technical")).state).toBe("clear");
    expect(assessIntegrity(content, content, hit(["new-clause"])).affected).toEqual([]);
  });

  it("asks for a rule where only restored clauses carry it over, and assumes none", () => {
    const content = text(4);
    // o1 reads as registered again; o2 does not.
    const current = rewritten(content, ["o2"]);
    expect(assessIntegrity(content, current, hit(["o1", "o2"]))).toMatchObject({ restored: ["o1"], state: "policy_needed" });
    // Over the threshold without the restored one, there is nothing to decide.
    expect(assessIntegrity(content, rewritten(content, ["o2", "o3"]), hit(["o1", "o2", "o3"])).state).toBe("reached");
  });
});

// ---- The committee record ----

const chair = { id: 1, name: "Chair" };
const second = { id: 2, name: "Vice-Chair" };
const NOW = 1_800_000_000_000;

let dir: string;
let pages: Awaited<ReturnType<typeof runWorker>>;
let db: Db;
let resolutionId: number;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "secretariat-legislation-"));
  process.env.DOCUMENTS_PATH = dir;
  writeFileSync(join(dir, "input.pdf"), textPdf(DRAFT));
  pages = await runWorker(join(dir, "input.pdf"));
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (command: Parameters<typeof execute>[3]) => execute(db, chair, getSnapshot(db, NOW).revision, command, NOW);
const open = (control: "portal" | "amendments") => executePortal(db, chair, { type: "control", control, open: true, expectedRevision: readControls(db).revision });
const board = (command: AmendmentCommand, actor = chair) => executeAmendment(db, actor, command, NOW);
const ledger = () => boardLedger(db, NOW).resolutions[0]!;
const item = (number: number): DeskAmendment => ledger().amendments.find((a) => a.number === number)!;
const one = (number: number) => ({ amendmentId: item(number).id, expectedRevision: item(number).revision });
const latest = () => getDocument(db, resolutionId).versions.at(-1)!;
const operative = () => latest().content.operative;

let key = 0;
/** A proposal against the latest text; `words` picks a range within the clause. */
function propose(code: string, at: number, over: Partial<AmendmentSubmission> = {}, words?: string) {
  const who = db.select().from(delegation).where(eq(delegation.code, code)).get()!;
  const target = operative()[at]!;
  const start = words === undefined ? null : target.text.indexOf(words);
  const id = submitAmendment(
    db,
    { id: who.id, name: who.name },
    {
      requestKey: `00000000-0000-4000-8000-${String(++key).padStart(12, "0")}`,
      documentId: resolutionId,
      baseVersion: latest().number,
      operation: "replace",
      clauseId: target.id,
      range: start === null ? null : { start, end: start + words!.length },
      position: null,
      proposedText: `Decides to close matter ${key}.`,
      justification: "Confidential reasoning of the delegation.",
      ...over,
    },
    NOW,
  );
  return db.select().from(amendment).where(eq(amendment.id, id)).get()!.number;
}
const admit = (...numbers: number[]) => numbers.forEach((n) => board({ type: "admit", ...one(n) }));
const deliberate = () => {
  run({ type: "stage.move", to: "formal_debate" });
  run({ type: "stage.move", to: "amendments" });
};
const present = (n: number) => board({ type: "present", ...one(n) });
const classify = (n: number, classification: "technical" | "substantive" = "substantive", reason = "") => board({ type: "classify", ...one(n), classification, reason });
const decide = (n: number, votes: { for: number; against: number; abstentions: number }) => {
  board({ type: "vote.open", ...one(n), contextAcknowledged: true });
  board({ type: "decide", ...one(n), expectedVersion: latest().number, votes });
};
function adopt(n: number, classification: "technical" | "substantive" = "substantive") {
  present(n);
  classify(n, classification);
  board({ type: "decide", ...one(n), expectedVersion: latest().number, consensus: true });
}

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  run({ type: "session.open" });
  run({ type: "stage.move", to: "roll_call" });
  for (const d of getSnapshot(db).delegations) run({ type: "attendance.mark", delegationId: d.id, status: "present" });
  run({ type: "stage.move", to: "opening_speeches" });
  run({ type: "stage.move", to: "floor" });
  run({ type: "stage.move", to: "lobbying" });
  resolutionId = submitDocument(db, chair, { name: "draft.pdf", type: "application/pdf", data: textPdf(DRAFT) }, 1);
  claimNext(db);
  finishExtraction(db, resolutionId, pages);
  executeDocument(db, chair, resolutionId, { type: "approve", confirmed: true, expectedRevision: getDocument(db, resolutionId).revision });
  open("portal");
  open("amendments");
  board({ type: "window.open", documentId: resolutionId, minutes: 60 });
});

describe("adoption", () => {
  it("writes a new immutable version and leaves the registered text and the submission as they were", () => {
    const n = propose("ALD", 3);
    const registered = latest();
    admit(n);
    deliberate();
    adopt(n);
    const versions = getDocument(db, resolutionId).versions;
    expect(versions.map((v) => [v.number, v.kind])).toEqual([[1, "verified"], [2, "amended"]]);
    expect(versions[0]).toEqual(registered);
    expect(operative()[3]).toMatchObject({ id: registered.content.operative[3]!.id, text: "Decides to close matter " + key + "." });
    expect(item(n)).toMatchObject({ outcome: "adopted", adoptedVersion: 2, submittedWording: `Decides to close matter ${key}.` });
    expect(() => db.run(sql`UPDATE amendment SET outcome = 'rejected'`)).toThrow();
    expect(() => db.run(sql`UPDATE amendment SET proposed_text = 'x'`)).toThrow();
    expect(() => db.run(sql`UPDATE document_version SET content = '{}'`)).toThrow();
  });

  it("marks a proposal on rewritten wording stale and never re-aims it", () => {
    const [a, b] = [propose("ALD", 3), propose("BAS", 3, { proposedText: "Decides to adjourn." })];
    admit(a, b);
    deliberate();
    adopt(a);
    expect(item(b)).toMatchObject({ stale: true, ifAdopted: null });
    present(b);
    classify(b);
    expect(() => board({ type: "vote.open", ...one(b) })).toThrow("has changed");
    expect(() => board({ type: "decide", ...one(b), expectedVersion: 2, consensus: true })).toThrow("has changed");
    expect(latest().number).toBe(2);
  });

  it("asks for acknowledgement when other words of the clause have changed", () => {
    const [a, b] = [propose("ALD", 3, { proposedText: "item" }, "matter"), propose("BAS", 3, { proposedText: "Resolves" }, "Decides")];
    admit(a, b);
    deliberate();
    adopt(a);
    expect(item(b)).toMatchObject({ stale: false, contextChanged: true });
    present(b);
    classify(b, "technical");
    expect(() => board({ type: "decide", ...one(b), expectedVersion: 2, consensus: true })).toThrow("changed elsewhere");
    board({ type: "decide", ...one(b), expectedVersion: 2, consensus: true, contextAcknowledged: true });
    expect(operative()[3]!.text).toBe("Resolves to remain seized of the item.");
  });

  it("goes stale, rather than moving, when an earlier edit shifts the chosen words", () => {
    const [a, b] = [propose("ALD", 3, { proposedText: "Resolves" }, "Decides"), propose("BAS", 3, { proposedText: "item" }, "matter")];
    admit(a, b);
    deliberate();
    adopt(a);
    expect(item(b)).toMatchObject({ stale: true });
  });

  it("renumbers after a deletion while later proposals keep their target", () => {
    const [remove, later] = [propose("ALD", 0, { operation: "delete", proposedText: "" }), propose("BAS", 3)];
    const target = operative()[3]!.id;
    admit(remove, later);
    deliberate();
    adopt(remove);
    expect(operative().map((c) => c.label)).toEqual(["1.", "2.", "3."]);
    expect(operative()[2]!.id).toBe(target);
    expect(item(later)).toMatchObject({ stale: false, summary: "Replace operative clause 3.", submittedPath: "Operative clause 4." });
    expect(ledger().integrity).toMatchObject({ operative: 4, threshold: 2, state: "clear", affected: [{ label: "1." }] });
  });

  it("needs a classification, a simple majority of those eligible and an honest count", () => {
    const n = propose("ALD", 3);
    admit(n);
    deliberate();
    present(n);
    expect(() => board({ type: "vote.open", ...one(n) })).toThrow("Classify");
    classify(n);
    board({ type: "vote.open", ...one(n) });
    expect(item(n).vote).toMatchObject({ eligible: 42, needed: 22 });
    // The stage cannot move from under an open vote.
    expect(() => run({ type: "stage.move", to: "voting" })).toThrow();
    expect(() => board({ type: "decide", ...one(n), expectedVersion: 1, votes: { for: 40, against: 3, abstentions: 0 } })).toThrow("eligible");
    board({ type: "decide", ...one(n), expectedVersion: 1, votes: { for: 21, against: 0, abstentions: 0 } });
    expect(item(n)).toMatchObject({ outcome: "rejected", adoptedVersion: null });
    expect(latest().number).toBe(1);
    expect(() => board({ type: "classify", ...one(n), classification: "technical", reason: "Changed my mind" })).toThrow("not adopted");
  });

  it("carries at exactly the majority", () => {
    const n = propose("ALD", 3);
    admit(n);
    deliberate();
    present(n);
    classify(n);
    decide(n, { for: 22, against: 20, abstentions: 0 });
    expect(item(n).outcome).toBe("adopted");
  });

  it("is refused outside deliberations", () => {
    const n = propose("ALD", 3);
    admit(n);
    expect(() => present(n)).toThrow("amendment deliberations");
  });

  it("refuses correction of the verified text once the working text has moved", () => {
    const n = propose("ALD", 3);
    admit(n);
    deliberate();
    adopt(n);
    expect(() => executeDocument(db, chair, resolutionId, { type: "correct", reason: "A late typo was found", expectedRevision: getDocument(db, resolutionId).revision })).toThrow();
  });
});

describe("the scrapping workflow", () => {
  function twoAdoptions() {
    const numbers = [propose("ALD", 0), propose("BAS", 3), propose("DOR", 2)];
    admit(...numbers);
    deliberate();
    adopt(numbers[0]!);
    expect(ledger().integrity.state).toBe("clear");
    expect(item(numbers[1]!).ifAdopted).toEqual({ affected: 2, state: "reached" });
    adopt(numbers[1]!);
    return numbers;
  }

  it("triggers at the threshold, blocks further adoption and the final vote, and is declared by a member", () => {
    const [, , third] = twoAdoptions();
    expect(ledger().integrity).toMatchObject({ state: "reached", line: "2 of 4 original operative clauses substantively changed. The threshold is 2." });
    expect(ledger().state).toMatchObject({ triggered: true, scrapped: false });
    present(third!);
    classify(third!);
    expect(() => board({ type: "vote.open", ...one(third!) })).toThrow("threshold has been reached");
    expect(() => run({ type: "stage.move", to: "voting" })).toThrow("cannot go to a final vote");
    expect(() => board({ type: "final.publish", documentId: resolutionId, expectedVersion: latest().number })).toThrow("cannot go to a final vote");

    board({ type: "scrap.declare", documentId: resolutionId, expectedRevision: ledger().state.revision }, second);
    expect(ledger().state).toMatchObject({ scrapped: true, scrappedBy: "Vice-Chair" });
    expect(() => classify(third!)).toThrow("scrapped");
    expect(() => propose("CAS", 3)).toThrow("scrapped");
    expect(() => db.run(sql`UPDATE resolution_state SET scrapped_at = NULL`)).toThrow();
  });

  it("is lifted by a reasoned correction of a classification made before the declaration", () => {
    const [first] = twoAdoptions();
    expect(() => classify(first!, "technical")).toThrow("Say why");
    classify(first!, "technical", "A renumbering only, on review.");
    expect(ledger().integrity.state).toBe("clear");
    expect(ledger().state.triggered).toBe(false);
    expect(db.select().from(auditEvent).all().map((a) => a.action)).toEqual(expect.arrayContaining(["integrity.threshold_reached", "integrity.threshold_withdrawn"]));
  });

  it("never counts technical amendments or new clauses", () => {
    const numbers = [
      propose("ALD", 0),
      propose("BAS", 3),
      propose("DOR", 2, { operation: "insert", position: "after", proposedText: "Decides to meet again." }),
    ];
    admit(...numbers);
    deliberate();
    adopt(numbers[0]!, "technical");
    adopt(numbers[2]!);
    adopt(numbers[1]!);
    expect(operative()).toHaveLength(5);
    expect(ledger().integrity).toMatchObject({ operative: 4, state: "clear", affected: [{ label: "4." }] });
  });

  it("does not let a whole-clause deletion pass as technical", () => {
    const n = propose("ALD", 0, { operation: "delete", proposedText: "" });
    admit(n);
    expect(() => classify(n, "technical")).toThrow("always substantive");
  });
});

describe("grouping and consolidation", () => {
  it("keeps the provenance of every source and never merges wording by itself", () => {
    const [a, b] = [propose("ALD", 3, { proposedText: "Decides to adjourn." }), propose("BAS", 3, { proposedText: "Decides to adjourn the matter." })];
    admit(a, b);
    board({ type: "group", documentId: resolutionId, relation: "equivalent", amendmentIds: [item(a).id, item(b).id] });
    expect(item(b).submittedWording).toBe("Decides to adjourn the matter.");
    board({ type: "consolidate", leadId: item(a).id, expectedRevision: item(a).revision, sources: [one(b)] });
    expect(item(a)).toMatchObject({ proposedText: "Decides to adjourn.", sources: [{ number: b, proposer: "Basmora", wording: "Decides to adjourn the matter." }] });
    expect(item(b)).toMatchObject({ consolidated: true, submittedWording: "Decides to adjourn the matter." });
    board({ type: "separate", leadId: item(a).id, expectedRevision: item(a).revision });
    expect(item(b).consolidated).toBe(false);
    expect(item(a).sources).toEqual([]);
  });

  it("clears the classification when the Board sets new wording", () => {
    const [a, b] = [propose("ALD", 3), propose("BAS", 3)];
    admit(a, b);
    classify(a);
    board({ type: "consolidate", leadId: item(a).id, expectedRevision: item(a).revision, sources: [one(b)], wording: "Decides to adjourn." });
    expect(item(a)).toMatchObject({ classification: null, proposedText: "Decides to adjourn." });
  });

  it("will not consolidate proposals on different clauses", () => {
    const [a, b] = [propose("ALD", 0), propose("BAS", 3)];
    admit(a, b);
    expect(() => board({ type: "consolidate", leadId: item(a).id, expectedRevision: item(a).revision, sources: [one(b)] })).toThrow("same clause");
  });
});

describe("two members acting at once", () => {
  it("lets the first act and refuses the second, whose view was out of date", () => {
    const n = propose("ALD", 3);
    const seen = one(n);
    board({ type: "admit", ...seen });
    expect(() => board({ type: "decline", ...seen }, second)).toThrow("changed before your action arrived");
    expect(item(n).status).toBe("admitted");
  });

  it("does not overwrite another member's order", () => {
    const numbers = [propose("ALD", 0), propose("BAS", 3), propose("DOR", 2)];
    admit(...numbers);
    const seen = numbers.map((n) => item(n).id);
    board({ type: "reorder", documentId: resolutionId, order: [seen[2]!, seen[0]!, seen[1]!], seen });
    expect(() => board({ type: "reorder", documentId: resolutionId, order: [...seen].reverse(), seen }, second)).toThrow("changed before");
    expect(ledger().amendments.map((a) => a.number)).toEqual([3, 1, 2]);
  });

  it("adopts once, and not against a text the member has not seen", () => {
    const [a, b] = [propose("ALD", 0), propose("BAS", 3)];
    admit(a, b);
    deliberate();
    present(a);
    classify(a);
    const decision = { type: "decide" as const, ...one(a), expectedVersion: 1, consensus: true };
    board(decision);
    expect(() => board(decision, second)).toThrow();
    present(b);
    classify(b);
    expect(() => board({ type: "decide", ...one(b), expectedVersion: 1, consensus: true }, second)).toThrow("changed before");
    expect(latest().number).toBe(2);
  });
});

describe("failure part way through a decision", () => {
  it("leaves nothing changed, and the decision can be repeated", () => {
    const n = propose("ALD", 3);
    admit(n);
    deliberate();
    present(n);
    classify(n);
    board({ type: "vote.open", ...one(n) });
    const state = () => ({
      amendment: db.select().from(amendment).all(),
      versions: db.select().from(documentVersion).all(),
      audit: db.select().from(auditEvent).all().length,
      desk: ledger().presented,
    });
    const before = state();
    db.run(sql`CREATE TRIGGER fail_adoption BEFORE INSERT ON audit_event WHEN NEW.action = 'amendment.adopted' BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    const command = { type: "decide" as const, ...one(n), expectedVersion: 1, votes: { for: 30, against: 2, abstentions: 0 } };
    expect(() => board(command)).toThrow();
    expect(state()).toEqual(before);
    db.run(sql`DROP TRIGGER fail_adoption`);
    board(command);
    expect(item(n).outcome).toBe("adopted");
  });
});

describe("semantic suggestions", () => {
  it("retrieve a near match without calling it equivalent or changing anything", async () => {
    const [a, b] = [
      propose("ALD", 0, { proposedText: "Decides that operators shall publish their orbits." }),
      propose("BAS", 3, { proposedText: "Decides that operators shall not publish their orbits." }),
    ];
    const { revision, ...settings } = readAiSettings(db);
    writeAiSettings(db, { ...settings, features: { ...defaultSettings().features, retrieval: true } }, revision + 1, new Date());
    // A model that thinks the two are all but the same, as embeddings often do with a negation.
    const provider: AiProvider = {
      testConnection: async () => ({ ok: true, version: "test", latencyMs: 1 }),
      listModels: async () => [],
      embed: async ({ texts }) => texts.map((_, i) => [1, i / 100]),
      analyse: async () => {
        throw new Error("Retrieval asks no language model.");
      },
    };
    const before = db.select().from(amendment).all();
    executeAi(db, chair, { type: "analyse.related", documentId: resolutionId });
    while (await runNext(db, () => provider));
    const { pairs } = suggestions(db, resolutionId);
    expect(pairs).toMatchObject([{ a, b, identical: false, equivalence: null }]);
    expect(pairs[0]!.retrieved).toBeGreaterThan(0.99);
    expect(db.select().from(amendment).all()).toEqual(before);
    expect(ledger().findings).toEqual([]);
    expect(ledger().groups).toEqual([]);
  });
});

describe("what the Chamber Display is given", () => {
  it("shows the amendment before the committee and no private matter", () => {
    const [a, b] = [propose("ALD", 3), propose("BAS", 0, { proposedText: "A proposal not yet heard." })];
    admit(a, b);
    deliberate();
    present(a);
    classify(a, "substantive", "Private note of the Board");
    board({ type: "group", documentId: resolutionId, relation: "unrelated", amendmentIds: [item(a).id, item(b).id], note: "Private grouping note" });
    const programme = getProgramme(db, NOW);
    expect(programme.scene.content.kind).toBe("amendment");
    const sent = JSON.stringify([programme, getSnapshot(db, NOW).legislation]);
    expect(sent).toContain(`Decides to close matter`);
    for (const secret of ["Confidential reasoning", "Private note", "Private grouping", "substantive", "A proposal not yet heard"]) expect(sent).not.toContain(secret);
  });

  it("follows a justification speech, the vote and the integrity outcome", () => {
    const [a, b] = [propose("ALD", 0), propose("BAS", 3)];
    admit(a, b);
    deliberate();
    present(a);
    const speaker = getSnapshot(db).delegations.find((d) => d.code === "ALD")!.id;
    run({ type: "amendment.speech", speech: "justification", delegationId: speaker });
    expect(getProgramme(db, NOW).scene.content.kind).toBe("amendment_speech");
    run({ type: "timer.end", target: "floor" });
    classify(a);
    board({ type: "vote.open", ...one(a) });
    expect(getProgramme(db, NOW).scene.content.kind).toBe("voting");
    board({ type: "decide", ...one(a), expectedVersion: 1, votes: { for: 30, against: 0, abstentions: 0 } });
    adopt(b);
    board({ type: "scrap.declare", documentId: resolutionId, expectedRevision: ledger().state.revision });
    expect(getSnapshot(db, NOW).legislation.scrapped).toMatchObject([{ affected: 2, operative: 4, threshold: 2 }]);
  });
});

describe("upgrading a database with amendments in it", () => {
  it("keeps them as submitted", () => {
    const folder = mkdtempSync(join(tmpdir(), "secretariat-upgrade-"));
    cpSync("drizzle", folder, { recursive: true });
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number }[] };
    writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 7) }));
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    migrate(drizzle(sqlite), { migrationsFolder: folder });
    sqlite.exec(`
      INSERT INTO committee (conference, name, abbreviation) VALUES ('C', 'N', 'A');
      INSERT INTO agenda (committee_id, code, title, position) VALUES (1, 'A', 'T', 1);
      INSERT INTO eb_user (username, display_name, password_hash) VALUES ('u', 'U', 'x');
      INSERT INTO delegation (committee_id, code, name, full_name) VALUES (1, 'ALD', 'Aldmere', 'Aldmere');
      INSERT INTO document (committee_id, agenda_id, number, storage_key, original_name, size_bytes, sha256, uploaded_by, uploaded_at) VALUES (1, 1, 1, 'k', 'a.pdf', 1, 'h', 1, 1);
      INSERT INTO document_version (document_id, number, content, content_hash, signatory_check, approved_by, approved_by_name, approved_at) VALUES (1, 1, '{}', 'h', '{}', 1, 'U', 1);
      INSERT INTO amendment (document_id, number, delegation_id, base_version, operation, target_id, target_path, original_text, proposed_text, justification, submitted_at, request_key)
        VALUES (1, 1, 1, 1, 'replace', 'c', 'Operative clause 1.', 'Old', 'New', 'Why', 1, 'r');
    `);
    migrateDatabase(drizzle(sqlite) as unknown as Db);
    expect(sqlite.prepare("SELECT proposed_text, classification, outcome FROM amendment").get()).toEqual({ proposed_text: "New", classification: null, outcome: null });
    expect(sqlite.prepare("SELECT kind FROM document_version").get()).toEqual({ kind: "verified" });
    expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    expect(() => sqlite.exec("UPDATE amendment SET proposed_text = 'x'")).toThrow();
    sqlite.close();
    rmSync(folder, { recursive: true, force: true });
  });
});
