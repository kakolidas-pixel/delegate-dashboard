import { describe, expect, it } from "vitest";
import { extractResolution } from "@/lib/resolution/extract";
import { parseParties } from "@/lib/resolution/names";
import { walk } from "@/lib/resolution/tree";
import type { Resolution } from "@/lib/resolution/types";
import { readPdf, UnreadableError } from "@/server/documents/read-pdf";
import { DRAFT, scannedPdf, textPdf, type FixtureLine } from "../fixtures/pdf";

const roster = ["Aldmere", "Basmora", "Dorvenne", "Belcarra", "Brisova", "Calvora", "Castellan Isles", "Corvath", "Dalmar", "Elsinar", "Estrava", "Falmouth Reach", "Ferrovia", "Galdora", "Halvard", "Illyra", "Iskavia", "Sarnia and Vell"].map(
  (name, i) => ({ id: i + 1, code: name.slice(0, 3).toUpperCase(), name, fullName: name }),
);
const read = async (pages: FixtureLine[][]) => extractResolution(await readPdf(textPdf(pages)), roster);
const outline = (r: Resolution) => walk(r).filter((p) => p.section === "operative").map((p) => `${p.depth}:${p.clause.label}`);
const codes = (warnings: { code: string }[]) => warnings.map((w) => w.code);

describe("a digitally generated draft", () => {
  it("is read into metadata, parties and clauses without changing the wording", async () => {
    const { resolution: r, warnings } = await read(DRAFT);
    expect(r.title).toBe("Transparency of dual-use satellites");
    expect(r.committee).toBe("Disarmament and International Security Committee");
    expect(r.issuingBody).toBe("The General Assembly,");
    expect(r.mainSubmitters).toEqual([{ text: "Aldmere", delegationId: 1 }]);
    expect(r.coSubmitters.map((p) => p.text)).toEqual(["Basmora", "Dorvenne"]);
    expect(r.signatories).toHaveLength(14);
    expect(r.signatories.every((p) => p.delegationId)).toBe(true);
    expect(r.preamble.map((c) => c.text)).toEqual(["Recalling the peaceful uses of outer space,", "Noting with concern that commercial satellites may serve military ends,"]);
    expect(outline(r)).toEqual(["0:1.", "0:2.", "1:(a)", "1:(b)", "2:(i)", "2:(ii)", "0:3.", "0:4."]);
    expect(r.operative[0]!.text).toBe("Invites Member States to notify the Register of any commercial satellite capable of military use;");
    expect(warnings.filter((w) => w.code !== "unplaced")).toEqual([]);
  });

  it("joins a clause that runs over a page and remembers both places", async () => {
    const { resolution } = await read(DRAFT);
    const third = resolution.operative[2]!;
    expect(third.text).toBe("Requests the Secretary-General to report annually on the state of notification, without prejudice to national security;");
    expect(third.source.map((b) => b.page)).toEqual([1, 2]);
    for (const b of third.source) expect(b.x + b.w).toBeLessThanOrEqual(1.001);
  });

  it("gives every clause its own permanent identifier, apart from its number", async () => {
    const { resolution } = await read(DRAFT);
    const ids = walk(resolution).map((p) => p.clause.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^cl_[a-z0-9]{12}$/.test(id))).toBe(true);
  });
});

describe("unusual numbering", () => {
  it("keeps gaps and repeats as printed, and says so", async () => {
    const { resolution, warnings } = await read([["Gaps", "Main submitter: Aldmere", "", "1. Calls for one;", "2. Calls for two;", "4. Calls for four;", "4. Calls for four again."]]);
    expect(outline(resolution)).toEqual(["0:1.", "0:2.", "0:4.", "0:4."]);
    expect(codes(warnings).filter((c) => c === "numbering")).toHaveLength(2);
  });

  it("tells a letter i from a roman one by what came before", async () => {
    const letters = await read([["T", "1. Decides:", { text: "(g) seven;", x: 100 }, { text: "(h) eight;", x: 100 }, { text: "(i) nine;", x: 100 }]]);
    expect(outline(letters.resolution)).toEqual(["0:1.", "1:(g)", "1:(h)", "1:(i)"]);
    const roman = await read([["T", "1. Decides:", { text: "a) first:", x: 100 }, { text: "i) inner;", x: 128 }, { text: "ii) inner two;", x: 128 }, { text: "b) second.", x: 100 }]]);
    expect(outline(roman.resolution)).toEqual(["0:1.", "1:a)", "2:i)", "2:ii)", "1:b)"]);
  });

  it("does not split a wrapped line that happens to start like a number", async () => {
    const { resolution } = await read([["T", "1. Recalls the principles adopted in", { text: "1967. and reaffirmed since;", x: 90 }, "2. Decides to meet."]]);
    expect(outline(resolution)).toEqual(["0:1.", "0:2."]);
    expect(resolution.operative[0]!.text).toContain("1967. and reaffirmed");
  });

  it("splits unnumbered operative clauses at their verbs and asks for a check", async () => {
    const { resolution, warnings } = await read([["T", "Recalling its earlier work,", "Calls for restraint;", "Decides to remain seized."]]);
    expect(resolution.preamble).toHaveLength(1);
    expect(resolution.operative.map((c) => c.label)).toEqual(["", ""]);
    expect(codes(warnings)).toContain("unnumbered");
  });

  it("keeps a hyphen at a line end and flags it", async () => {
    const { resolution, warnings } = await read([["T", "1. Encourages inter-", { text: "national co-operation.", x: 90 }]]);
    expect(resolution.operative[0]!.text).toBe("Encourages inter-national co-operation.");
    expect(codes(warnings)).toContain("hyphen");
  });
});

describe("malformed or missing metadata", () => {
  it("leaves empty what the document does not say, and never invents a title", async () => {
    const { resolution, warnings } = await read([["1. Calls for restraint;", "2. Decides to meet."]]);
    expect(resolution.title).toBe("");
    expect(resolution.mainSubmitters).toEqual([]);
    expect(codes(warnings)).toEqual(expect.arrayContaining(["no_title", "no_main", "no_signatories", "no_preamble"]));
  });

  it("reads loose punctuation and keeps unknown names as written", async () => {
    const { resolution } = await read([[{ text: "A title", size: 20 }, "MAIN SUBMITTER - the delegation of Aldmere", "Sponsors and others", "Signatories:", { text: "Narnia; Basmora and Dorvenne.", x: 90 }, "1. Calls for restraint."]]);
    expect(resolution.mainSubmitters[0]!.delegationId).toBe(1);
    expect(resolution.signatories).toEqual([
      { text: "Narnia", delegationId: null },
      { text: "Basmora", delegationId: 2 },
      { text: "Dorvenne", delegationId: 3 },
    ]);
  });

  it("does not split a delegation whose name contains 'and'", () => {
    expect(parseParties("Sarnia and Vell, Aldmere and Basmora", roster).map((p) => p.text)).toEqual(["Sarnia and Vell", "Aldmere", "Basmora"]);
  });

  it("lists lines it could not place instead of dropping them", async () => {
    const { warnings } = await read([["A title", "Some stray remark", "1. Decides to meet.", "Page footer text in the middle"]]);
    const listed = warnings.filter((w) => w.code === "unplaced").map((w) => w.message);
    expect(listed.join()).toContain("Page footer text in the middle");
  });
});

describe("failures", () => {
  it("says why a damaged file cannot be read", async () => {
    await expect(readPdf(Buffer.from("%PDF-1.4\nnonsense\n%%EOF"))).rejects.toThrow(UnreadableError);
  });
  it("refuses a file over the page limit", async () => {
    await expect(readPdf(textPdf([["a"], ["b"], ["c"]]), { maxPages: 2, maxOcrPages: 0 })).rejects.toThrow(/limit is 2/);
  });
  it("refuses a file with nothing to read", async () => {
    await expect(readPdf(textPdf([[]]), { maxPages: 5, maxOcrPages: 0 })).rejects.toThrow(/No text/);
  });
});

describe("a scanned draft", () => {
  it("is read by OCR, placed on the page and marked for checking", async () => {
    const pages = await readPdf(scannedPdf([[{ text: "Transparency of satellites", size: 22 }, "Main submitter: Aldmere", "", "The General Assembly,", "", "1. Calls for restraint in orbit;", "2. Decides to remain seized of the matter."]]));
    expect(pages[0]!.method).toBe("ocr");
    const { resolution, warnings } = extractResolution(pages, roster);
    expect(codes(warnings)).toContain("ocr");
    expect(resolution.mainSubmitters[0]!.delegationId).toBe(1);
    expect(resolution.operative.map((c) => c.text)).toEqual(["Calls for restraint in orbit;", "Decides to remain seized of the matter."]);
    expect(resolution.operative[0]!.source[0]!.y).toBeGreaterThan(0.1);
  }, 60_000);
});
