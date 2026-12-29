/**
 * What a rule can say about a resolution's form: numbering, hierarchy and the
 * punctuation convention. No model is involved. Mandatory fields and the
 * signatory threshold are in validate.ts.
 */
import { walk, type Placed } from "./tree";
import { SECTIONS, type Resolution, type SectionId } from "./types";

export type Check = { code: "numbering" | "hierarchy" | "formatting"; message: string; clauseId?: string };

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv", "xvi", "xvii", "xviii", "xix", "xx"];
const core = (label: string) => label.trim().replace(/^\(/, "").replace(/[.):]+$/, "").toLowerCase();

type Style = "number" | "letter" | "roman";
function valueIn(style: Style, label: string): number | null {
  const c = core(label);
  if (style === "number") return /^\d+$/.test(c) ? Number(c) : null;
  if (style === "letter") return /^[a-z]$/.test(c) ? c.charCodeAt(0) - 96 : null;
  return ROMAN.includes(c) ? ROMAN.indexOf(c) + 1 : null;
}
/** "i" is both a letter and a numeral: the second sibling settles which. */
function styleOf(labels: string[]): Style | null {
  const first = labels[0]!;
  if (valueIn("number", first) !== null) return "number";
  if (core(first) === "i" && (labels.length < 2 || valueIn("roman", labels[1]!) === 2)) return "roman";
  if (valueIn("letter", first) !== null) return "letter";
  return valueIn("roman", first) !== null ? "roman" : null;
}

function numbering(siblings: Placed[]): Check[] {
  const labelled = siblings.filter((p) => p.clause.label.trim());
  if (!labelled.length) return [];
  const out: Check[] = [];
  if (labelled.length < siblings.length)
    for (const p of siblings.filter((p) => !p.clause.label.trim())) out.push({ code: "numbering", message: `${p.path} has no number while others beside it have one.`, clauseId: p.clause.id });
  const style = styleOf(labelled.map((p) => p.clause.label));
  if (!style) return [...out, { code: "numbering", message: `${labelled[0]!.path}: the numbering “${labelled[0]!.clause.label}” is not a recognised form.`, clauseId: labelled[0]!.clause.id }];
  let expected = 1;
  for (const p of labelled) {
    const value = valueIn(style, p.clause.label);
    if (value === null) out.push({ code: "numbering", message: `${p.path}: “${p.clause.label}” does not follow the form of the numbers beside it.`, clauseId: p.clause.id });
    else if (value !== expected) out.push({ code: "numbering", message: `${p.path}: numbered “${p.clause.label}” where ${expected} in the sequence was expected.`, clauseId: p.clause.id });
    expected = (value ?? expected) + 1;
  }
  return out;
}

export function checkForm(resolution: Resolution): Check[] {
  const placed = walk(resolution);
  const groups = new Map<string, Placed[]>();
  for (const p of placed) {
    const key = `${p.section}:${p.parentId ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const out: Check[] = [];
  for (const [key, siblings] of groups) {
    out.push(...numbering(siblings));
    if (!key.endsWith(":") && siblings.length === 1) out.push({ code: "hierarchy", message: `${siblings[0]!.path} is the only subclause of its clause.`, clauseId: siblings[0]!.clause.id });
  }
  for (const section of Object.keys(SECTIONS) as SectionId[]) {
    const own = placed.filter((p) => p.section === section);
    own.forEach((p, i) => {
      const text = p.clause.text.trim();
      if (!text) return;
      const note = (message: string) => out.push({ code: "formatting", message: `${p.path} ${message}`, clauseId: p.clause.id });
      if (p.clause.children.length) {
        if (!/[:,;—-]$/.test(text)) note("introduces subclauses but does not end with a colon or comma.");
      } else if (section === "preamble") {
        if (!/,$/.test(text)) note("is preambulatory and does not end with a comma.");
      } else if (i === own.length - 1) {
        if (!/\.$/.test(text)) note("is the last operative clause and does not end with a full stop.");
      } else if (!/(;|; and|; or)$/.test(text)) note("does not end with a semicolon.");
    });
  }
  return out;
}
