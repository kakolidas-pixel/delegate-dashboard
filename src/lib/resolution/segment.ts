/**
 * A resolution as short references and clause text, cut into pieces a small
 * model can read whole. Pure. Nothing is dropped: every character of every
 * clause is in some piece, and a clause too long for one piece is divided
 * into numbered parts that keep its reference.
 */
import { SECTIONS, type Clause, type SectionId } from "./types";

export type Item = { ref: string; text: string; part?: string };
type Content = { preamble: Readable[]; operative: Readable[] };
type Readable = Pick<Clause, "label" | "text"> & { children: Readable[] };

/**
 * References come from position (O2, O2.1), not from the printed numbering,
 * which may be wrong or repeated. `names` says what each is called on screen.
 */
export function clauseBlocks(content: Content): { blocks: Item[][]; names: Record<string, string> } {
  const blocks: Item[][] = [];
  const names: Record<string, string> = {};
  for (const section of Object.keys(SECTIONS) as SectionId[]) {
    content[section].forEach((top, i) => {
      const block: Item[] = [];
      const visit = (clause: Readable, ref: string, name: string) => {
        names[ref] = name;
        block.push({ ref, text: clause.label ? `${clause.label} ${clause.text}` : clause.text });
        clause.children.forEach((child, j) => visit(child, `${ref}.${j + 1}`, `${name} ${child.label || j + 1}`));
      };
      visit(top, `${section === "preamble" ? "P" : "O"}${i + 1}`, `${section === "preamble" ? "Preambulatory" : "Operative"} clause ${i + 1}`);
      blocks.push(block);
    });
  }
  return { blocks, names };
}

/** The size of an item as it will be sent. */
export const sizeOf = (item: Item) => JSON.stringify(item, null, 1).length + 2;

function divide(item: Item, budget: number): Item[] {
  const room = Math.max(80, budget - sizeOf({ ref: item.ref, text: "", part: "999 of 999" }));
  const pieces: string[] = [];
  let rest = item.text;
  // Escapes make the sent form longer than the text, so the text is cut shorter until it fits.
  while (rest.length) {
    let take = Math.min(rest.length, room);
    while (take > 40 && JSON.stringify(rest.slice(0, take)).length > room) take = Math.floor(take * 0.9);
    if (take < rest.length) {
      const space = rest.lastIndexOf(" ", take);
      if (space > take / 2) take = space + 1;
    }
    pieces.push(rest.slice(0, take));
    rest = rest.slice(take);
  }
  return pieces.length < 2 ? [item] : pieces.map((text, i) => ({ ref: item.ref, text, part: `${i + 1} of ${pieces.length}` }));
}

/** Whole clauses with their subclauses stay together where they fit. */
export function segment(blocks: Item[][], budget: number): Item[][] {
  const out: Item[][] = [];
  let current: Item[] = [];
  let used = 0;
  const flush = () => {
    if (current.length) out.push(current);
    current = [];
    used = 0;
  };
  for (const block of blocks) {
    const size = block.reduce((n, i) => n + sizeOf(i), 0);
    if (used + size > budget && size <= budget) flush();
    for (const item of block.flatMap((i) => (sizeOf(i) > budget ? divide(i, budget) : [i]))) {
      if (used + sizeOf(item) > budget) flush();
      current.push(item);
      used += sizeOf(item);
    }
  }
  flush();
  return out;
}
