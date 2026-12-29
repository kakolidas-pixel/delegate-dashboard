"use client";

/**
 * Resolution and amendment analysis on the review screens. Rule checks are shown
 * as findings of fact; the model's answers are in pencil and advisory. Nothing
 * here changes a document, an amendment or the proceedings.
 */
import { useState } from "react";
import { JOB_STATUS, waitText } from "@/lib/ai";
import type { AiCommand } from "@/server/ai/service";
import type { Analysis as One, DocumentAnalysis } from "@/server/ai/documents";
import type { Flag, Stored } from "@/server/ai/tasks";
import { Button } from "../ui";
import { useSuggestions } from "./Suggestions";

const CATEGORY = { contradiction: "Contradiction", ambiguity: "Ambiguity", omission: "Missing information", redundancy: "Redundancy", scope: "Difference in scope", possible: "Possible inconsistency", formatting: "Formatting", clarity: "Clarity" } as const;
const ASK: Record<One["kind"], string> = {
  doc_summary: "Summarise",
  doc_checks: "Check for gaps and clarity",
  doc_contradictions: "Look for contradictions",
  doc_redundancy: "Look for redundancy",
  doc_ambiguity: "Examine ambiguity",
  doc_crossref: "Compare with a document",
  amendment_summary: "Summarise the amendment",
  amendment_implications: "Explain its implications",
  amendment_consistency: "Check against related clauses",
  materiality: "Technical or substantive",
};

const name = (a: One, ref: string) => a.names[ref] ?? ref;

function Result({ a }: { a: One }) {
  const result = a.answer!.result!;
  if ("flags" in result) {
    const { flags, dropped, discarded } = result as unknown as { flags: Flag[]; dropped?: number; discarded?: { cited: string[]; explanation: string }[] };
    return (
      <>
        {flags.length ? (
          <ul className="m-0 pl-5">
            {flags.map((f, i) => (
              <li key={i}>
                <b>
                  {CATEGORY[f.category as keyof typeof CATEGORY] ?? f.category}, {f.clauses.map((c) => name(a, c)).join(" and ")}:
                </b>{" "}
                {f.explanation} <span>({f.confidence} confidence)</span>
                {!!f.evidence?.length && <span> Quoted: {f.evidence.map((e) => `“${e}”`).join(" and ")}.</span>}
                {f.note && <span> {f.note}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0">{dropped ? "Incomplete: nothing could be tied to a clause. This is not a clean result." : "Nothing found. That is not proof there is nothing."}</p>
        )}
        {!!dropped && (
          <p className="m-0">
            {dropped} {dropped === 1 ? "finding was" : "findings were"} set aside for not citing the clauses sent. Check by hand{discarded?.length ? `: ${discarded.map((d) => d.explanation).join(" / ")}` : "."}
          </p>
        )}
      </>
    );
  }
  if (a.kind === "doc_summary") {
    const r = result as Stored<"doc_summary">;
    return (
      <>
        <p className="m-0 whitespace-pre-line">{r.summary}</p>
        {r.notes?.map((n) => (
          <p key={n} className="m-0">
            {n}
          </p>
        ))}
        <p className="m-0">
          <b>Category:</b> {r.category}
        </p>
        {r.entities.length > 0 && (
          <p className="m-0">
            <b>Named:</b> {r.entities.map((e) => `${e.name} (${e.type})`).join("; ")}
          </p>
        )}
      </>
    );
  }
  if (a.kind === "amendment_implications") {
    const r = result as Stored<"amendment_implications">;
    return r.changes.length ? (
      <ul className="m-0 pl-5">
        {r.changes.map((c, i) => (
          <li key={i}>
            <b>{c.aspect}:</b> {c.explanation}
          </li>
        ))}
        <li>Confidence: {r.confidence}</li>
      </ul>
    ) : (
      <p className="m-0">No substantive change found ({r.confidence} confidence).</p>
    );
  }
  return <p className="m-0">{(result as Stored<"amendment_summary">).summary}</p>;
}

function Entry({ a, suspended, onAsk }: { a: One; suspended: boolean; onAsk: () => void }) {
  const answer = a.answer;
  const waiting = answer?.status === "pending" || answer?.status === "running";
  const finished = !!answer?.result;
  return (
    <div className="grid gap-1" data-testid={`analysis-${a.kind}`}>
      <div className="row">
        <b>{a.label.replace(/^(Resolution|Amendment): /, "").replace(/^./, (c) => c.toUpperCase())}</b>
        <span className="muted text-sm">{a.tier === "complex" ? "Complex model" : "Routine model"}</span>
        {a.enabled && !waiting && !finished && (
          <Button variant="quiet" disabled={suspended} onClick={onAsk}>
            {answer ? "Try again" : a.outdated ? "Refresh" : ASK[a.kind]}
          </Button>
        )}
      </div>
      {a.coverage && (
        <p className="muted m-0 text-sm">
          Targeted: {a.coverage.checked} of {a.coverage.of} other clauses share terms with the wording and are checked.
        </p>
      )}
      {a.outdated && !answer && <p className="muted m-0 text-sm">The text has changed since this was last answered.</p>}
      {answer && (
        <div className="pencil">
          {(answer.result as { addressed?: boolean } | null)?.addressed && <p className="m-0">The text contains wording addressed to a model. Read this answer with particular care.</p>}
          {finished ? (
            <Result a={a} />
          ) : (
            <span>
              Local model: {JOB_STATUS[answer.status].toLowerCase()}. {answer.status === "running" && answer.progress ? `${answer.progress} parts read. ` : ""}
              {answer.wait ? `${waitText(answer.wait).replace(/^./, (c) => c.toUpperCase())}. ` : ""}
              {answer.error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const command = (documentId: number, a: One, amendmentId?: number): AiCommand =>
  amendmentId
    ? { type: "analyse.amendment", amendmentId, task: a.kind as "amendment_summary" }
    : { type: "analyse.document", documentId, task: a.kind as "doc_summary", otherDocumentId: a.otherDocumentId };

/** The buttons for tasks switched on but not yet asked come from the answers list, so each appears once. */
export function AmendmentAnalysis({
  documentId,
  amendmentId,
  data,
  ask,
}: {
  documentId: number;
  amendmentId: number;
  data: { suspended: boolean; analysis: DocumentAnalysis };
  ask: (c: AiCommand) => Promise<void>;
}) {
  const items = data.analysis.amendments.find((a) => a.amendmentId === amendmentId)?.items ?? [];
  if (!items.length) return null;
  return (
    <div className="grid gap-2" aria-label="Analysis of this amendment">
      {items.map((a) => (
        <Entry key={a.kind} a={a} suspended={data.suspended} onAsk={() => void ask(command(documentId, a, amendmentId))} />
      ))}
    </div>
  );
}

export function DocumentAnalysisPanel({ documentId, refreshOn }: { documentId: number; refreshOn: unknown }) {
  const { data, message, ask } = useSuggestions(documentId, refreshOn);
  const [other, setOther] = useState("");
  if (!data) return <p className="muted m-0">Loading the analysis.</p>;
  const { checks, others, document: items, crossref } = data.analysis;
  return (
    <section aria-label="Analysis" className="panel">
      <h3>Rule checks</h3>
      <p className="muted m-0 text-sm">Numbering, hierarchy and punctuation, decided by rule. No model is involved.</p>
      {checks.length ? (
        <ul className="records">
          {checks.map((c, i) => (
            <li key={i}>
              <span>{c.message}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0">No fault of form found.</p>
      )}
      <h3>Local model</h3>
      <p className="muted m-0 text-sm">Advisory, and it can be wrong. Read the clauses it names. The Board decides.</p>
      {data.suspended && <p className="m-0">AI assistance is suspended. Everything else works without it.</p>}
      {message && (
        <p className="m-0" role="status">
          {message}
        </p>
      )}
      {!items.length && !crossref && <p className="muted m-0">Analysis of resolutions is switched off. It can be turned on in Settings.</p>}
      {items.map((a) => (
        <Entry key={`${a.kind}-${a.otherDocumentId ?? ""}`} a={a} suspended={data.suspended} onAsk={() => void ask(command(documentId, a))} />
      ))}
      {crossref && others.length > 0 && (
        <div className="row">
          <div className="field grow">
            <label htmlFor="ai-other">Compare with another document</label>
            <select id="ai-other" value={other} onChange={(e) => setOther(e.target.value)}>
              <option value="">Choose one</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <Button variant="quiet" disabled={!other || data.suspended} onClick={() => void ask({ type: "analyse.document", documentId, task: "doc_crossref", otherDocumentId: Number(other) })}>
            Compare
          </Button>
        </div>
      )}
    </section>
  );
}
