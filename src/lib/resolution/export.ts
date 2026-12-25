/**
 * A resolution laid out as an ordered run of blocks. The text export is written
 * from it now; the amended PDF will be generated from the same blocks.
 */
import type { Clause, Resolution } from "./types";

export type Block = { kind: "title" | "meta" | "body" | "preamble" | "operative"; depth: number; label: string; text: string; clauseId?: string };

export function layout(resolution: Resolution, name: (id: number) => string | undefined): Block[] {
  const list = (parties: Resolution["signatories"]) => parties.map((p) => (p.delegationId ? (name(p.delegationId) ?? p.text) : p.text)).join(", ");
  const meta = (label: string, text: string): Block[] => (text ? [{ kind: "meta", depth: 0, label, text }] : []);
  const clauses = (kind: "preamble" | "operative", items: Clause[], depth = 0): Block[] =>
    items.flatMap((c) => [{ kind, depth, label: c.label, text: c.text, clauseId: c.id }, ...clauses(kind, c.children, depth + 1)]);
  return [
    { kind: "title", depth: 0, label: "", text: resolution.title },
    ...meta("Committee", resolution.committee),
    ...meta("Topic", resolution.agendaTopic),
    ...meta("Main submitter", list(resolution.mainSubmitters)),
    ...meta("Co-submitters", list(resolution.coSubmitters)),
    ...meta("Signatories", list(resolution.signatories)),
    ...(resolution.issuingBody ? [{ kind: "body", depth: 0, label: "", text: resolution.issuingBody } as Block] : []),
    ...clauses("preamble", resolution.preamble),
    ...clauses("operative", resolution.operative),
  ];
}

export const toText = (blocks: Block[]) =>
  blocks
    .map((b) => (b.kind === "meta" ? `${b.label}: ${b.text}` : `${"    ".repeat(b.depth)}${b.label ? `${b.label} ` : ""}${b.text}`))
    .join("\n\n") + "\n";
