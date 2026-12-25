/** Pieces the desk's three regions share. */
import { Fragment } from "react";
import { wordDiff } from "@/lib/legislation/analysis";
import type { AmendmentCommand, DeskAmendment, DeskResolution } from "@/server/legislation/board";

export type Send = (command: AmendmentCommand) => Promise<boolean>;
export type Item = DeskAmendment;
export type Resolution = DeskResolution;

export const act = (a: Item) => ({ amendmentId: a.id, expectedRevision: a.revision });
export const isWaiting = (a: Item) => a.status === "admitted" && !a.outcome && !a.consolidated;
export const isIncoming = (a: Item) => a.status === "submitted" && !a.outcome && !a.consolidated;

/** Word-level differences. Removed words are struck through and added words underlined, so print keeps both. */
export function Diff({ from, to }: { from: string; to: string }) {
  return (
    <p className="clause-text m-0 whitespace-pre-wrap" data-testid="diff">
      {wordDiff(from, to).map((s, i) => (s.kind === "added" ? <ins key={i}>{s.text}</ins> : s.kind === "removed" ? <Fragment key={i}><del>{s.text}</del>{" "}</Fragment> : <span key={i}>{s.text}</span>))}
    </p>
  );
}

/** The short marks a queue line carries. Words, never colour alone. */
export function flags(a: Item): string[] {
  return [
    a.stale && "Stale target",
    a.mootIf.length > 0 && `May fall with ${a.mootIf.join(", ")}`,
    a.contextChanged && "Clause has moved on",
    a.vote && "Voting",
    a.classification === "technical" && "Technical",
    a.classification === "substantive" && "Substantive",
    a.sources.length > 0 && `Includes ${a.sources.map((s) => s.number).join(", ")}`,
  ].filter((f): f is string => !!f);
}
