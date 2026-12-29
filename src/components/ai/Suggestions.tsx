"use client";

/** The model's answers, always in pencil. Nothing here changes a document or an amendment. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { JOB_STATUS, READINGS, waitText } from "@/lib/ai";
import type { AiCommand, Suggestion, Suggestions } from "@/server/ai/service";
import { Button } from "../ui";

export function useSuggestions(documentId: number, refreshOn: unknown) {
  const [data, setData] = useState<Suggestions | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const response = await fetch(`/api/eb/ai/suggestions?documentId=${documentId}`, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setData((await response.json()) as Suggestions);
  }, [documentId]);

  const answers = data ? [...data.structure.map((s) => s.answer), ...data.materiality.map((m) => m.answer), ...data.pairs.flatMap((p) => [p.equivalence, p.conflict])] : [];
  const analyses = data ? [...data.analysis.document, ...data.analysis.amendments.flatMap((a) => a.items)].map((a) => a.answer) : [];
  const waiting = [...answers, ...analyses, data?.related].some((a) => a?.status === "pending" || a?.status === "running");
  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    // Often only while something is on the way.
    const every = window.setInterval(() => void refresh(), waiting ? 2000 : 15_000);
    return () => {
      window.clearTimeout(id);
      window.clearInterval(every);
    };
  }, [refresh, refreshOn, waiting]);

  const ask = useCallback(
    async (command: AiCommand) => {
      const response = await fetch("/api/eb/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
      const body = (await response?.json().catch(() => null)) as { message?: string; error?: string } | null;
      setMessage(body?.error ?? body?.message ?? "The server did not answer. Proceedings are not affected.");
      await refresh();
    },
    [refresh],
  );
  return { data, message, ask };
}

function Pencil({ answer, children }: { answer: Suggestion; children: ReactNode }) {
  return (
    <div className="pencil">
      {answer.result ? (
        children
      ) : (
        <span>
          Local model: {JOB_STATUS[answer.status].toLowerCase()}. {answer.wait && `${waitText(answer.wait)}. `}
          {answer.error}
        </span>
      )}
    </div>
  );
}

export function Materiality({ answer }: { answer: Suggestion<"materiality"> }) {
  const r = answer.result;
  const words = { technical: "Suggests technical", substantive: "May be substantive: review it", unsure: "For the Board: technical or substantive is not clear" };
  const body = r && (
    <>
      <b>{words[r.suggestion]}.</b> {r.reason} {r.markers.length > 0 && `${r.markers.join(". ")}.`} {r.addressed && "The text contains wording addressed to a model."} The Board decides.
    </>
  );
  // A rule's finding is not the model's, and is not shown in pencil.
  if (r?.basis === "rule") return <p className="m-0">Rule check. {body}</p>;
  return <Pencil answer={answer}>{body}</Pencil>;
}

export function Pair({ pair }: { pair: Suggestions["pairs"][number] }) {
  const { equivalence, conflict } = pair;
  const eq = equivalence?.result;
  const co = conflict?.result;
  const verdict = { equivalent: "Probably equivalent in substance", potentially_equivalent: "Potentially equivalent: compare them", different: "Possible substantive difference", unsure: "Cannot tell whether they are equivalent" };
  const relation = { conflicting: "May conflict", complementary: "May complement each other", independent: "Appear independent", unsure: "Cannot tell how they relate" };
  return (
    <div className="grid gap-2" data-testid={`pair-${pair.a}-${pair.b}`}>
      <p className="m-0 font-semibold">
        Amendments {pair.a} and {pair.b}
        {pair.identical && ": identical wording and target"}
      </p>
      {pair.retrieved !== null && (
        <div className="pencil">Found close in meaning (similarity {pair.retrieved.toFixed(2)}). That is a reason to read both, not a finding that they are equivalent.</div>
      )}
      {equivalence && (
        <Pencil answer={equivalence}>
          {eq && (
            <>
              {eq.basis === "rule" && "Rule check. "}
              <b>{verdict[eq.verdict]}.</b> {eq.reason} {eq.differences.length > 0 && `Differences: ${eq.differences.join("; ")}.`}{" "}
              {eq.similarity !== undefined && `Embedding similarity ${eq.similarity.toFixed(2)}, which says nothing about legal force.`}
            </>
          )}
        </Pencil>
      )}
      {conflict && (
        <Pencil answer={conflict}>
          {co && (
            <>
              <b>{relation[co.relation]}.</b> {co.explanation} {co.terms.length > 0 && `Terms: ${co.terms.join("; ")}.`}
            </>
          )}
        </Pencil>
      )}
    </div>
  );
}

export function StructureReadings({ documentId, refreshOn }: { documentId: number; refreshOn: unknown }) {
  const { data, message, ask } = useSuggestions(documentId, refreshOn);
  if (!data?.features.structure || data.structure.length === 0) return null;
  return (
    <section aria-label="Suggested readings" className="grid gap-2">
      <h3>A second reading of the doubtful lines</h3>
      <div className="row">
        <Button variant="quiet" disabled={data.suspended} onClick={() => void ask({ type: "analyse.structure", documentId })}>
          Ask the local model
        </Button>
        {data.suspended && <span className="muted">AI assistance is suspended.</span>}
      </div>
      {message && (
        <p className="m-0" role="status">
          {message}
        </p>
      )}
      {data.structure.map(
        ({ lines, answer }, part) =>
          answer && (
            <Pencil key={part} answer={answer}>
              <ul className="m-0 pl-5">
                {answer.result?.items.map((item) => (
                  <li key={item.n}>
                    {lines.find((l) => l.n === item.n)?.note} <b>Perhaps {READINGS[item.reading]}.</b> {item.reason}
                  </li>
                ))}
              </ul>
            </Pencil>
          ),
      )}
    </section>
  );
}
