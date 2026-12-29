/**
 * Deterministic structure from lines of text. It assigns every line to a field or
 * a clause, or lists it as left out. It never supplies wording, a title or a
 * number that the document does not contain.
 */
import { parseParties, type RosterName } from "./names";
import { emptyResolution, newClauseId, type Box, type Clause, type Line, type PageText, type Resolution, type Warning } from "./types";

// ---- Numbering ----

type Style = "decimal" | "dotted" | "alpha" | "upper" | "roman" | "upperRoman" | "bullet";
export type Label = { label: string; token: string; styles: Style[]; bracket: string; rest: string };

const LABEL = /^(\(?)([0-9]{1,3}(?:\.[0-9]{1,3}){0,3}|[ivxl]{1,6}|[IVXL]{1,6}|[a-z]{1,2}|[A-Z])([.)])(?=\s|$)\s*(.*)$/;
const BULLET = /^([•◦▪‣·–—-])\s+(.*)$/;

export function readLabel(text: string): Label | null {
  const bullet = BULLET.exec(text);
  if (bullet) return { label: bullet[1]!, token: bullet[1]!, styles: ["bullet"], bracket: bullet[1]!, rest: bullet[2]! };
  const m = LABEL.exec(text);
  if (!m) return null;
  const [, open = "", token = "", close = "", rest = ""] = m;
  const styles: Style[] = [];
  if (/^\d+$/.test(token)) styles.push("decimal");
  else if (token.includes(".")) styles.push("dotted");
  else {
    if (/^[ivxl]+$/.test(token)) styles.push("roman");
    if (/^[IVXL]+$/.test(token)) styles.push("upperRoman");
    if (/^([a-z])\1?$/.test(token)) styles.push("alpha");
    if (/^[A-Z]$/.test(token)) styles.push("upper");
  }
  return styles.length ? { label: `${open}${token}${close}`, token, styles, bracket: `${open}${close}`, rest } : null;
}

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50 };
function ordinal(token: string, style: Style): number {
  const t = token.toLowerCase();
  if (style === "decimal") return Number(t);
  if (style === "dotted") return Number(t.split(".").at(-1));
  if (style === "alpha" || style === "upper") return t.charCodeAt(0) - 96 + (t.length - 1) * 26;
  if (style === "bullet") return 0;
  return [...t].reduce((n, c, i) => n + (ROMAN[c]! < (ROMAN[t[i + 1] ?? ""] ?? 0) ? -ROMAN[c]! : ROMAN[c]!), 0);
}

type Level = { style: Style; bracket: string; depth: number; last: number; clause: Clause; x: number };

/** Which level this label belongs to: a sibling of an open one, or a new child. */
function place(stack: Level[], found: Label): { index: number; style: Style; expected: boolean } {
  const depth = found.token.split(".").length;
  // A sibling that continues the sequence is the strongest evidence, deepest first.
  for (let i = stack.length - 1; i >= 0; i--) {
    const level = stack[i]!;
    if (found.styles.includes(level.style) && found.bracket === level.bracket && (level.style !== "dotted" || level.depth === depth)) {
      if (level.style === "bullet" || ordinal(found.token, level.style) === level.last + 1) return { index: i, style: level.style, expected: true };
    }
  }
  // "i" after anything but "h" starts a roman sublist rather than continuing letters.
  const first = found.styles.find((s) => s === "bullet" || s === "dotted" || ordinal(found.token, s) === 1);
  if (first) return { index: stack.length, style: first, expected: true };
  for (let i = stack.length - 1; i >= 0; i--) {
    const level = stack[i]!;
    if (found.styles.includes(level.style) && found.bracket === level.bracket) return { index: i, style: level.style, expected: false };
  }
  return { index: stack.length, style: found.styles[0]!, expected: false };
}

// ---- Line recognition ----

const META = /^(main[\s-]*submitters?|main[\s-]*sponsors?|submitted by|proposed by|co[\s-]*submitters?|co[\s-]*sponsors?|signator(?:y|ies)|committee|forum|agenda(?: topic)?|topic|question of|title)\s*(?::|\s[-–—]\s)\s*(.*)$/i;
const BODY = /^(the )?(general assembly|disarmament and international security committee|first committee|disec|committee|security council)\s*[,:]?$/i;
const OPENER =
  /^(?:(?:deeply|further|fully|also|gravely|strongly|keenly|once again)\s+)?(acknowledging|affirming|alarmed|approving|aware|bearing|believing|concerned|confident|considering|contemplating|convinced|declaring|deploring|desiring|emphasizing|emphasising|expecting|expressing|fulfilling|guided|having|keeping|mindful|noting|observing|reaffirming|realizing|realising|recalling|recognizing|recognising|referring|seeking|stressing|taking|underlining|viewing|welcoming)\b/i;
const VERB =
  /^(?:(?:further|also|strongly|once again)\s+)?(accepts|affirms|approves|authorizes|authorises|calls|condemns|confirms|congratulates|decides|declares|demands|deplores|designates|directs|emphasizes|emphasises|encourages|endorses|expresses|invites|notes|proclaims|reaffirms|recommends|regrets|reminds|requests|resolves|solemnly|stresses|supports|takes|trusts|urges)\b/i;
export const PAGE_NUMBER = /^(page\s+)?\d{1,3}(\s*(of|\/)\s*\d{1,3})?$|^[-–]\s*\d{1,3}\s*[-–]$/i;

const box = ({ page, x, y, w, h }: Line): Box => ({ page, x, y, w, h });
const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Running headers and footers: page numbers, and lines repeated in the margins of several pages. */
function withoutFurniture(pages: PageText[], warnings: Warning[]): Line[] {
  const margin = (l: Line) => l.y < 0.08 || l.y + l.h > 0.92;
  const key = (l: Line) => l.text.trim().replace(/\d+/g, "#");
  const seen = new Map<string, Set<number>>();
  for (const l of pages.flatMap((p) => p.lines).filter(margin)) seen.set(key(l), (seen.get(key(l)) ?? new Set()).add(l.page));
  const dropped = new Map<string, number[]>();
  const kept = pages
    .flatMap((p) => p.lines)
    .filter((l) => {
      const text = l.text.trim();
      if (!text) return false;
      if (!margin(l) || !(PAGE_NUMBER.test(text) || seen.get(key(l))!.size > 1)) return true;
      dropped.set(key(l), [...(dropped.get(key(l)) ?? []), l.page]);
      return false;
    });
  for (const [text, on] of dropped)
    warnings.push({ code: "furniture", message: `Left out as a running header or footer (page ${[...new Set(on)].join(", ")}): “${text}”`, page: on[0] });
  return kept;
}

export function extractResolution(pages: PageText[], roster: RosterName[]): { resolution: Resolution; warnings: Warning[] } {
  const warnings: Warning[] = [];
  const resolution = emptyResolution();
  for (const p of pages) {
    if (p.method === "ocr") warnings.push({ code: "ocr", message: `Page ${p.number} was read by OCR. Check every word against the image.`, page: p.number });
    if (p.method === "empty") warnings.push({ code: "empty_page", message: `No text could be read on page ${p.number}.`, page: p.number });
    const doubtful = p.lines.filter((l) => l.confidence !== undefined && l.confidence < 75);
    if (doubtful.length)
      warnings.push({ code: "low_confidence", message: `Page ${p.number}: ${doubtful.length} lines were read with low confidence, the first being “${doubtful[0]!.text}”.`, page: p.number });
  }
  const lines = withoutFurniture(pages, warnings);
  const bodySize = median(lines.map((l) => l.h));
  const unplaced: Line[] = [];

  // ---- Front matter ----
  const values: Record<string, string[]> = {};
  const front: Line[] = [];
  let index = 0;
  let open: string | null = null;
  let previous: Line | null = null;
  for (; index < lines.length; index++) {
    const line = lines[index]!;
    const text = line.text.trim();
    const meta = META.exec(text);
    if (meta) {
      const name = meta[1]!.toLowerCase().replace(/[\s-]+/g, " ");
      open = /^co ?(sub|spon)/.test(name) ? "co" : /^signator/.test(name) ? "signatories" : /^(main|submitted|proposed)/.test(name) ? "main" : /^(committee|forum)/.test(name) ? "committee" : name === "title" ? "title" : "topic";
      (values[open] ??= []).push(meta[2]!.trim());
      previous = line;
      continue;
    }
    if (BODY.test(text)) {
      resolution.issuingBody = text;
      index++;
      break;
    }
    if (readLabel(text) || (OPENER.test(text) && /[,;:]$/.test(text))) break;
    const list = open === "main" || open === "co" || open === "signatories";
    const value = open ? values[open]!.at(-1)! : "";
    // A list runs on after a trailing comma or an indented line close beneath it.
    if (list && previous && line.y - previous.y < previous.h * 2.2 && line.page === previous.page && (/[,;&]$/.test(value) || line.x > previous.x + 0.01 || value === "")) {
      values[open!]![values[open!]!.length - 1] = `${value} ${text}`.trim();
      previous = line;
      continue;
    }
    open = null;
    front.push(line);
  }

  const party = (key: string) => parseParties((values[key] ?? []).join(","), roster);
  resolution.mainSubmitters = party("main");
  resolution.coSubmitters = party("co");
  resolution.signatories = party("signatories");
  resolution.committee = (values.committee?.[0] ?? "").slice(0, 200);
  resolution.agendaTopic = (values.topic?.[0] ?? "").slice(0, 400);
  resolution.title = (values.title?.[0] ?? "").slice(0, 400);

  // A title is taken only when the page sets it apart; otherwise the Board types it from the original.
  if (!resolution.title) {
    const candidates = front.filter((l) => l.page === 1 && !/^[A-Z]{2,}[/ -]?\d/.test(l.text.trim()));
    const largest = Math.max(0, ...candidates.map((l) => l.h));
    const chosen = largest > bodySize * 1.15 ? candidates.filter((l) => l.h > largest * 0.95) : candidates.length === 1 ? candidates : [];
    resolution.title = chosen.map((l) => l.text.trim()).join(" ").slice(0, 400);
    for (const l of chosen) front.splice(front.indexOf(l), 1);
    if (resolution.title && largest <= bodySize * 1.15)
      warnings.push({ code: "title_guess", message: "The title was taken from the only unlabelled line above the clauses. Check it." });
  }
  unplaced.push(...front);
  if (!resolution.title) warnings.push({ code: "no_title", message: "No title could be identified. Type it from the original." });
  if (!resolution.mainSubmitters.length) warnings.push({ code: "no_main", message: "No main submitter line was found." });
  if (!resolution.signatories.length) warnings.push({ code: "no_signatories", message: "No signatories line was found." });

  // ---- Clauses ----
  const join = (clause: Clause, line: Line, text: string) => {
    if (/\p{L}-$/u.test(clause.text)) {
      // Kept as printed: whether the hyphen belongs to the word is for a person to say.
      clause.text += text;
      warnings.push({ code: "hyphen", message: `A word broke at a line end with a hyphen. Check “${clause.text.slice(-40)}”.`, clauseId: clause.id, page: line.page });
    } else clause.text = clause.text ? `${clause.text} ${text}` : text;
    clause.source.push(box(line));
  };
  const start = (line: Line, label: string, text: string): Clause => ({ id: newClauseId(), label, text, source: [box(line)], children: [] });

  let stack: Level[] = [];
  let lastPreamble: Clause | null = null;
  let last: Line | null = null;
  let closed = false; // Set once an operative part ends; later unrelated lines are listed, not absorbed.
  const numbered = lines.slice(index).some((l) => readLabel(l.text.trim()));
  let unnumbered: Clause | null = null;

  for (; index < lines.length; index++) {
    const line = lines[index]!;
    const text = line.text.trim();
    const meta = META.exec(text);
    if (meta && /^signator/i.test(meta[1]!)) {
      // Signatories are sometimes listed after the clauses.
      let value = meta[2]!;
      while (index + 1 < lines.length && !readLabel(lines[index + 1]!.text.trim()) && (/[,;&]$/.test(value) || !value)) value += ` ${lines[++index]!.text.trim()}`;
      resolution.signatories.push(...parseParties(value, roster));
      closed = true;
      continue;
    }
    const current = stack.at(-1)?.clause ?? unnumbered;
    const found = readLabel(text);
    if (found) {
      const at = place(stack, found);
      const ends = !current || /[;:,.]$|\b(and|or)$/i.test(current.text);
      // A wrapped line can begin with something that looks like a number. It must fit, or follow punctuation.
      if (at.expected || ends || line.x < (stack.at(-1)?.x ?? 1) - 0.005) {
        const clause = start(line, found.label, found.rest);
        const sibling = stack[at.index];
        const value = ordinal(found.token, at.style);
        if (sibling && value !== sibling.last + 1 && at.style !== "bullet")
          warnings.push({ code: "numbering", message: `Numbering goes from ${sibling.clause.label} to ${found.label}. It is kept as printed.`, clauseId: clause.id, page: line.page });
        if (!sibling && value !== 1 && at.style !== "bullet" && at.style !== "dotted")
          warnings.push({ code: "numbering", message: `A list starts at ${found.label}. It is kept as printed.`, clauseId: clause.id, page: line.page });
        const parent = stack[at.index - 1]?.clause;
        (parent ? parent.children : resolution.operative).push(clause);
        stack = [...stack.slice(0, at.index), { style: at.style, bracket: found.bracket, depth: found.token.split(".").length, last: value, clause, x: line.x }];
        last = line;
        closed = false;
        continue;
      }
      warnings.push({ code: "numbering", message: `“${text.slice(0, 40)}” looks numbered but does not fit the sequence, so it was read as a continuation.`, clauseId: current?.id, page: line.page });
    }

    if (stack.length) {
      const level = stack.at(-1)!;
      // After a full stop, a line set no further in than the number belongs to no clause.
      if (closed || (/\.$/.test(level.clause.text) && line.x <= level.x + 0.005)) {
        unplaced.push(line);
        closed = true;
      } else join(level.clause, line, text);
      last = line;
      continue;
    }

    const ended = (c: Clause | null) => !c || /[,;:]$/.test(c.text);
    const gap = last && line.page === last.page ? line.y - last.y > last.h * 1.8 : false;
    if (!numbered && VERB.test(text) && (unnumbered ? /[;.:]$/.test(unnumbered.text) : ended(lastPreamble))) {
      unnumbered = start(line, "", text);
      resolution.operative.push(unnumbered);
    } else if (unnumbered) {
      join(unnumbered, line, text);
    } else if (lastPreamble && !(ended(lastPreamble) && (gap || OPENER.test(text)))) {
      join(lastPreamble, line, text);
    } else if (OPENER.test(text) || (lastPreamble && ended(lastPreamble))) {
      lastPreamble = start(line, "", text);
      resolution.preamble.push(lastPreamble);
    } else unplaced.push(line);
    last = line;
  }

  if (!resolution.preamble.length) warnings.push({ code: "no_preamble", message: "No preambulatory clauses were identified." });
  if (!resolution.operative.length) warnings.push({ code: "no_operative", message: "No operative clauses were identified." });
  else if (!numbered) warnings.push({ code: "unnumbered", message: "The operative clauses are not numbered. They were split at their opening verbs; check each break." });
  for (const l of unplaced.slice(0, 40)) warnings.push({ code: "unplaced", message: `Not placed in any field or clause: “${l.text.trim()}”`, page: l.page });
  if (unplaced.length > 40) warnings.push({ code: "unplaced", message: `${unplaced.length - 40} further lines were not placed.` });
  return { resolution, warnings };
}
