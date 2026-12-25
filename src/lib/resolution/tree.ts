/** Structural edits to the clause tree, and a record of what differs between two forms of it. */
import { newClauseId, PARTY_ROLES, SECTIONS, type Clause, type PartyRole, type Resolution, type SectionId } from "./types";

export type Placed = { clause: Clause; section: SectionId; depth: number; parentId: string | null; index: number; siblings: number; path: string };

export function walk(resolution: Resolution): Placed[] {
  const out: Placed[] = [];
  for (const section of Object.keys(SECTIONS) as SectionId[]) {
    const visit = (list: Clause[], depth: number, parent: Placed | null) =>
      list.forEach((clause, index) => {
        const own = clause.label || `${section === "preamble" ? "Preambulatory" : "Operative"} ${index + 1}`;
        const placed: Placed = { clause, section, depth, parentId: parent?.clause.id ?? null, index, siblings: list.length, path: parent ? `${parent.path} ${own}` : own };
        out.push(placed);
        visit(clause.children, depth + 1, placed);
      });
    visit(resolution[section], 0, null);
  }
  return out;
}

export const findClause = (resolution: Resolution, id: string) => walk(resolution).find((p) => p.clause.id === id) ?? null;

export type Edit =
  | { type: "up" | "down" | "indent" | "outdent" | "remove" | "merge" | "add"; id: string }
  | { type: "append"; section: SectionId }
  | { type: "split"; id: string; at: number }
  | { type: "change"; id: string; label?: string; text?: string };

/** Returns a new resolution; an edit that cannot apply returns the old one unchanged. */
export function editTree(resolution: Resolution, edit: Edit, id: () => string = newClauseId): Resolution {
  const next = structuredClone(resolution);
  const blank = (): Clause => ({ id: id(), label: "", text: "", source: [], children: [] });
  if (edit.type === "append") {
    next[edit.section].push(blank());
    return next;
  }
  const locate = (list: Clause[], parents: { list: Clause[]; index: number }[]): { list: Clause[]; index: number; parents: typeof parents } | null => {
    for (let index = 0; index < list.length; index++) {
      if (list[index]!.id === edit.id) return { list, index, parents };
      const inner = locate(list[index]!.children, [...parents, { list, index }]);
      if (inner) return inner;
    }
    return null;
  };
  const found = locate(next.preamble, []) ?? locate(next.operative, []);
  if (!found) return resolution;
  const { list, index, parents } = found;
  const clause = list[index]!;
  const parent = parents.at(-1);

  switch (edit.type) {
    case "change":
      if (edit.label !== undefined) clause.label = edit.label;
      if (edit.text !== undefined) clause.text = edit.text;
      break;
    case "up":
    case "down": {
      const to = index + (edit.type === "up" ? -1 : 1);
      if (to < 0 || to >= list.length) return resolution;
      [list[index], list[to]] = [list[to]!, clause];
      break;
    }
    case "indent":
      if (index === 0) return resolution;
      list.splice(index, 1);
      list[index - 1]!.children.push(clause);
      break;
    case "outdent":
      if (!parent) return resolution;
      list.splice(index, 1);
      parent.list.splice(parent.index + 1, 0, clause);
      break;
    case "remove":
      list.splice(index, 1);
      break;
    case "add":
      list.splice(index + 1, 0, blank());
      break;
    case "split": {
      if (edit.at <= 0 || edit.at >= clause.text.length) return resolution;
      const rest = clause.text.slice(edit.at).trim();
      clause.text = clause.text.slice(0, edit.at).trim();
      // The first part keeps the identity; the second is a new clause read from the same lines.
      list.splice(index + 1, 0, { id: id(), label: "", text: rest, source: structuredClone(clause.source), children: clause.children });
      clause.children = [];
      break;
    }
    case "merge": {
      const before = list[index - 1];
      if (!before) return resolution;
      before.text = `${before.text} ${clause.label ? `${clause.label} ` : ""}${clause.text}`.trim();
      before.source.push(...clause.source);
      before.children.push(...clause.children);
      list.splice(index, 1);
      break;
    }
  }
  return next;
}

export type Change = { what: string; from: string | null; to: string | null; clauseId?: string };

/** Every difference a person could care about, for the record of corrections. */
export function changes(before: Resolution, after: Resolution): Change[] {
  const out: Change[] = [];
  const note = (what: string, from: string | null, to: string | null, clauseId?: string) => from !== to && out.push({ what, from, to, clauseId });
  note("Title", before.title, after.title);
  note("Committee", before.committee, after.committee);
  note("Agenda topic", before.agendaTopic, after.agendaTopic);
  note("Issuing body", before.issuingBody, after.issuingBody);
  for (const role of Object.keys(PARTY_ROLES) as PartyRole[]) {
    const list = (r: Resolution) => r[role].map((p) => `${p.text}${p.delegationId ? ` [${p.delegationId}]` : " [unmatched]"}`).join("; ");
    note(PARTY_ROLES[role], list(before), list(after));
  }
  const old = new Map(walk(before).map((p) => [p.clause.id, p]));
  for (const p of walk(after)) {
    const was = old.get(p.clause.id);
    old.delete(p.clause.id);
    const id = p.clause.id;
    if (!was) {
      out.push({ what: `${p.path} added`, from: null, to: p.clause.text, clauseId: id });
      continue;
    }
    note(`${p.path} text`, was.clause.text, p.clause.text, id);
    note(`${p.path} number`, was.clause.label, p.clause.label, id);
    if (was.parentId !== p.parentId || was.section !== p.section || was.index !== p.index) note(`${p.path} position`, was.path, p.path === was.path ? `${p.path} (reordered)` : p.path, id);
  }
  for (const [id, p] of old) out.push({ what: `${p.path} removed`, from: p.clause.text, to: null, clauseId: id });
  return out;
}
