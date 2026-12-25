/**
 * Applying one adopted amendment to a structured resolution. Pure. The input is
 * never changed, clause identifiers are never reassigned, and a proposal whose
 * quoted words no longer match is refused, not re-aimed.
 */
import { wholeText, type Operation, type Position } from "../amendment";
import { newClauseId, SECTIONS, type Clause, type Resolution, type SectionId } from "../resolution/types";

export type Change = {
  operation: Operation;
  targetId: string;
  rangeStart: number | null;
  rangeEnd: number | null;
  position: Position | null;
  originalText: string;
  /** The wording to be applied: the Board's consolidated wording where there is one. */
  proposedText: string;
};

export type Found = { section: SectionId; list: Clause[]; index: number; clause: Clause; top: Clause; depth: number; path: string };

export function findIn(resolution: Resolution, id: string): Found | null {
  for (const section of Object.keys(SECTIONS) as SectionId[]) {
    const visit = (list: Clause[], top: Clause | null, depth: number, prefix: string): Found | null => {
      for (const [index, clause] of list.entries()) {
        const path = `${prefix} ${clause.label || index + 1}`;
        if (clause.id === id) return { section, list, index, clause, top: top ?? clause, depth, path };
        const inner = visit(clause.children, top ?? clause, depth + 1, path);
        if (inner) return inner;
      }
      return null;
    };
    const found = visit(resolution[section], null, 0, section === "preamble" ? "Preambulatory clause" : "Operative clause");
    if (found) return found;
  }
  return null;
}

/** The words the proposal refers to, as they read now; null if the clause has gone. */
export function quoted(resolution: Resolution, change: Pick<Change, "targetId" | "rangeStart" | "rangeEnd">): string | null {
  const found = findIn(resolution, change.targetId);
  if (!found) return null;
  return change.rangeStart === null ? wholeText(found.clause) : found.clause.text.slice(change.rangeStart, change.rangeEnd!);
}

export const isStaleAgainst = (resolution: Resolution, change: Pick<Change, "targetId" | "rangeStart" | "rangeEnd" | "originalText">) =>
  quoted(resolution, change) !== change.originalText;

// ---- Numbering ----

type Style = "decimal" | "alpha" | "upper" | "roman";
const ROMAN: [number, string][] = [[100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
const toRoman = (n: number) => ROMAN.reduce((out, [value, glyph]) => { while (n >= value) { out += glyph; n -= value; } return out; }, "");
const fromRoman = (s: string) => { for (let n = 1; n <= 200; n++) if (toRoman(n) === s) return n; return 0; };
const write = (style: Style, n: number) =>
  style === "decimal" ? String(n) : style === "roman" ? toRoman(n) : (style === "upper" ? String.fromCharCode(64 + n) : String.fromCharCode(96 + n));

type Numbering = { prefix: string; suffix: string; style: Style; first: number };

/** How a list is numbered, or null if its labels do not follow one plain sequence style. */
export function numberingOf(labels: string[]): Numbering | null {
  const parts = labels.map((l) => /^(\(?)([0-9]+|[a-z]+|[A-Z])([.)]?)$/.exec(l.trim()));
  if (!parts.length || parts.some((p) => !p)) return null;
  const tokens = parts.map((p) => p![2]!);
  const [, prefix, head, suffix] = parts[0]!;
  if (parts.some((p) => p![1] !== prefix || p![3] !== suffix)) return null;
  let style: Style;
  if (tokens.every((t) => /^\d+$/.test(t))) style = "decimal";
  else if (tokens.every((t) => fromRoman(t) > 0) && (fromRoman(tokens[0]!) === 1 || tokens.some((t) => t.length > 1))) style = "roman";
  else if (tokens.every((t) => /^[a-z]$/.test(t))) style = "alpha";
  else if (tokens.every((t) => /^[A-Z]$/.test(t))) style = "upper";
  else return null;
  const first = style === "decimal" ? Number(head) : style === "roman" ? fromRoman(head!) : head!.toLowerCase().charCodeAt(0) - 96;
  return { prefix: prefix!, suffix: suffix!, style, first };
}

/** Writes a fresh sequence over a list whose numbering was read before it changed. */
function renumber(list: Clause[], numbering: Numbering | null) {
  if (!numbering) return;
  list.forEach((clause, i) => {
    clause.label = `${numbering.prefix}${write(numbering.style, numbering.first + i)}${numbering.suffix}`;
  });
}

// ---- Applying ----

/** Removes or adds words without leaving doubled spaces or a space before a mark. */
const tidy = (text: string) => text.replace(/[ \t]{2,}/g, " ").replace(/ +([,;:.!?)])/g, "$1").replace(/\( +/g, "(").trim();
const spliceWords = (before: string, words: string, after: string) => {
  const lead = before && words && !/\s$/.test(before) && !/^[\s,;:.!?)]/.test(words) ? " " : "";
  const tail = after && words && !/^[\s,;:.!?)]/.test(after) && !/\s$/.test(words) ? " " : "";
  return tidy(before + lead + words + tail + after);
};

export type Applied = {
  resolution: Resolution;
  /** The top-level operative clause whose substance this touches; null for the preamble and for a wholly new operative clause. */
  affectedClauseId: string | null;
  insertedId: string | null;
};

export function applyChange(current: Resolution, change: Change, id: () => string = newClauseId): Applied | { error: string } {
  const next = structuredClone(current);
  const found = findIn(next, change.targetId);
  if (!found) return { error: "The clause it refers to is no longer in the text." };
  if (isStaleAgainst(next, change)) return { error: "The wording it refers to has changed. It cannot be applied." };
  const { list, index, clause, section, top, depth } = found;
  const touched = section === "operative" ? top.id : null;
  const done = (affectedClauseId: string | null, insertedId: string | null = null): Applied => ({ resolution: next, affectedClauseId, insertedId });

  if (change.position) {
    // A new clause. It takes a number in its list; its neighbours keep their identities.
    const fresh: Clause = { id: id(), label: "", text: change.proposedText, source: [], children: [] };
    if (change.position === "sub") {
      const numbering = numberingOf(clause.children.map((c) => c.label)) ?? (clause.children.length ? null : { prefix: "(", suffix: ")", style: "alpha" as const, first: 1 });
      clause.children.push(fresh);
      renumber(clause.children, numbering);
      return done(touched, fresh.id);
    }
    const numbering = numberingOf(list.map((c) => c.label));
    list.splice(change.position === "before" ? index : index + 1, 0, fresh);
    renumber(list, numbering);
    // A new top-level clause changes no original one; a new subclause changes the clause that holds it.
    return done(depth === 0 ? null : touched, fresh.id);
  }

  if (change.rangeStart === null) {
    if (change.operation === "delete") {
      const numbering = numberingOf(list.map((c) => c.label));
      list.splice(index, 1);
      renumber(list, numbering);
    } else {
      // The proposal quoted the clause with its subclauses, so it replaces them too.
      clause.text = change.proposedText;
      clause.children = [];
    }
    return done(touched);
  }

  const before = clause.text.slice(0, change.rangeStart);
  const words = clause.text.slice(change.rangeStart, change.rangeEnd!);
  const after = clause.text.slice(change.rangeEnd!);
  const text =
    change.operation === "delete"
      ? tidy(before + after)
      : change.operation === "replace"
        ? tidy(before + change.proposedText + after)
        : spliceWords(before + words, change.proposedText, after);
  if (!text) return { error: "That would leave the clause empty. Delete the whole clause instead." };
  clause.text = text;
  return done(touched);
}
