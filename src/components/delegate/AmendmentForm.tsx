"use client";

/**
 * The delegate writes on yellow. The original wording is taken from the verified
 * text, never typed, and nothing here suggests or completes wording.
 */
import { useMemo, useState } from "react";
import {
  captureTarget, describe, JUSTIFICATION_LIMIT, locate, POSITIONS, PROPOSED_LIMIT, tokens, wholeText, type Operation, type Position,
} from "@/lib/amendment";
import type { ResolutionView } from "@/lib/portal";
import { Gavel } from "../Gavel";
import { Paper } from "../ui";
import { requestKey, Step } from "./shared";

/** The three things a delegate can do, in the words they would use. */
const ACTIONS: Record<Operation, string> = { replace: "Change the wording", delete: "Remove it", insert: "Add something new" };

function Choice<T extends string>({ legend, name, options, value, onChange }: { legend: string; name: string; options: Record<T, string>; value: T; onChange: (v: T) => void }) {
  return (
    <fieldset className="options">
      <legend className={legend ? undefined : "sr-only"}>{legend || name}</legend>
      {(Object.keys(options) as T[]).map((key) => (
        <label key={key}>
          <input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} /> {options[key]}
        </label>
      ))}
    </fieldset>
  );
}

export function AmendmentForm({ doc, clauseId, onSent }: { doc: ResolutionView; clauseId: string; onSent: () => void }) {
  // The version the delegate began writing against. If it moves, they must choose again.
  const [base] = useState(doc.version);
  const [operation, setOperation] = useState<Operation>("replace");
  const [scope, setScope] = useState<"clause" | "words">("clause");
  const [position, setPosition] = useState<Position>("after");
  const [ends, setEnds] = useState<number[]>([]);
  const [proposed, setProposed] = useState("");
  const [justification, setJustification] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const found = locate(doc, clauseId);
  const words = useMemo(() => tokens(found?.clause.text ?? ""), [found?.clause.text]);
  const chosen = ends.map((i) => words[i]!).filter(Boolean);
  const range = scope === "words" && chosen.length ? { start: Math.min(...chosen.map((w) => w.start)), end: Math.max(...chosen.map((w) => w.end)) } : null;
  const draft = {
    documentId: doc.id,
    baseVersion: base,
    operation,
    clauseId,
    range,
    position: operation === "insert" && scope === "clause" ? position : null,
    proposedText: operation === "delete" ? "" : proposed.trim(),
    justification: justification.trim(),
  };
  // A new key for new content, the same key when the same content is sent again.
  const content = JSON.stringify(draft);
  const [sending, setSending] = useState({ content: "", key: "" });

  if (!found) return <p>That clause is no longer in the text. Go back and choose again.</p>;
  const target = scope === "words" && !range ? { error: "Choose the words." } : captureTarget(doc, draft);
  // Shown as soon as the words are chosen, before anything has been written.
  const original = range ? found.clause.text.slice(range.start, range.end) : scope === "clause" ? wholeText(found.clause) : "";
  const stopped = base !== doc.version ? "The text changed while you were writing. Go back, read the new version and choose the clause again." : !doc.submission.open ? doc.submission.reason : null;
  const missing = "error" in target ? target.error : !draft.justification ? "Write your reason." : null;
  const writes = operation !== "delete";
  const summary = describe({ operation, position: draft.position, rangeStart: range?.start ?? null, targetPath: found.path });

  async function send() {
    const key = sending.content === content ? sending.key : requestKey();
    setSending({ content, key });
    setBusy(true);
    const response = await fetch("/api/delegate/amendments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...draft, requestKey: key }),
    }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (response?.ok) return onSent();
    setProblem(body?.error ?? "No answer from the server. Press send again; it will not be counted twice.");
  }

  return (
    <>
      <h1 className="editorial-heading">Amend {found.path.charAt(0).toLowerCase() + found.path.slice(1)}</h1>
      <Paper stock="blue" title="The clause now" aside={`Version ${doc.version}`}>
        <p className="clause-text m-0 whitespace-pre-wrap">{wholeText(found.clause)}</p>
      </Paper>
      {stopped && (
        <p className="notice live" role="alert">
          {stopped}
        </p>
      )}

      <Step n={1} title="What do you want to do?">
        <Choice legend="" name="What do you want to do?" options={ACTIONS} value={operation} onChange={(v) => { setOperation(v); setProblem(null); }} />
      </Step>

      <Step n={2} title={operation === "insert" ? "What are you adding?" : "How much of the clause?"}>
        <Choice
          legend=""
          name="Which part"
          options={operation === "insert" ? { clause: "A new clause", words: "Words inside this clause" } : { clause: found.clause.children.length ? "The whole clause and its subclauses" : "The whole clause", words: "Some words" }}
          value={scope}
          onChange={(v) => { setScope(v); setEnds([]); }}
        />
        {operation === "insert" && scope === "clause" && <Choice legend="Where?" name="position" options={POSITIONS} value={position} onChange={setPosition} />}
        {scope === "words" && (
          <fieldset className="words">
            <legend>
              {ends.length === 1
                ? "Now tap the last word. For one word only, leave it as it is."
                : operation === "insert"
                  ? "Tap the first word, then the last, of the phrase your words should follow"
                  : "Tap the first word, then the last"}
            </legend>
            {words.map((w, i) => {
              const on = !!range && w.start >= range.start && w.end <= range.end;
              return (
                <button key={w.start} type="button" aria-pressed={on} onClick={() => setEnds(ends.length === 1 ? [ends[0]!, i] : [i])}>
                  {w.text}
                </button>
              );
            })}
          </fieldset>
        )}
        {original && scope === "words" && (
          <div data-testid="original">
            <b>{operation === "insert" ? "Your words go after" : "You chose"}</b>
            <p className="clause-text m-0 whitespace-pre-wrap">{original}</p>
          </div>
        )}
      </Step>

      {writes && (
        <Step n={3} title="Write your wording">
          <div className="field">
            <label htmlFor="proposed">Proposed wording</label>
            <textarea id="proposed" rows={4} maxLength={PROPOSED_LIMIT} value={proposed} onChange={(e) => setProposed(e.target.value)} />
          </div>
        </Step>
      )}

      <Step n={writes ? 4 : 3} title="Say why">
        <div className="field">
          <label htmlFor="justification">Your justification, in your own words</label>
          <textarea id="justification" rows={3} maxLength={JUSTIFICATION_LIMIT} value={justification} onChange={(e) => setJustification(e.target.value)} />
        </div>
      </Step>

      <Step n={writes ? 5 : 4} title="Check and send">
        <Paper stock="yellow" title="Your amendment">
          <p className="m-0 font-semibold">{summary}</p>
          {original && <p className="clause-text m-0 whitespace-pre-wrap">{operation === "insert" ? <span>After: {original}</span> : <del>{original}</del>}</p>}
          {writes && draft.proposedText && (
            <p className="clause-text m-0 whitespace-pre-wrap">
              <ins>{draft.proposedText}</ins>
            </p>
          )}
        </Paper>
        {problem && (
          <p className="notice live" role="alert">
            {problem}
          </p>
        )}
        <p className="m-0" role="status">
          {stopped ?? (missing ? `Before you can send: ${missing}` : "Ready. Once sent it cannot be edited.")}
        </p>
        <Gavel label="Send the amendment" again="Press again to send" disabled={!!stopped || !!missing || busy} onConfirm={() => void send()} />
      </Step>
    </>
  );
}
