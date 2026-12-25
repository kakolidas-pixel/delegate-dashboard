"use client";

/** One task in three steps: prepare the PDF, choose it, send it. Then follow it. */
import { useRef, useState } from "react";
import type { PortalState, Receipt } from "@/lib/portal";
import { Button, Paper } from "../ui";
import { Step, when } from "./shared";

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const STEPS = ["Received", "With the Board", "Verified"];

/** The headings the server looks for. The Board checks what was read against the PDF. */
const LAYOUT = `Title: …
Agenda: …
Main submitter: …
Co-submitters: …, …
Signatories: …, …, …

Recalling …,
Noting …,

1. Requests …;
   a. …;
2. Decides …`;

export function Upload({ state, onSent }: { state: PortalState; onSent: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<Receipt | null>(null);

  function send(event: React.FormEvent) {
    event.preventDefault();
    if (!chosen) return setProblem("Choose a PDF first.");
    setProblem(null);
    setSent(null);
    setProgress(0);
    // XMLHttpRequest, because fetch cannot report how much has been sent.
    const request = new XMLHttpRequest();
    request.open("POST", "/api/delegate/submissions");
    request.responseType = "json";
    request.upload.onprogress = (e) => e.lengthComputable && setProgress(Math.round((e.loaded / e.total) * 100));
    request.onloadend = () => {
      setProgress(null);
      const body = request.response as { receipt?: Receipt; error?: string } | null;
      if (body?.receipt) {
        setSent(body.receipt);
        setChosen(null);
        if (file.current) file.current.value = "";
      } else setProblem(body?.error ?? "No answer from the server. Look under Your drafts before sending again.");
      onSent();
    };
    const form = new FormData();
    form.set("file", chosen);
    request.send(form);
  }

  return (
    <>
      <header className="grid gap-1">
        <h1 className="editorial-heading">Submit a draft resolution</h1>
        <p className="m-0">A whole resolution, as a PDF. To change one already before the committee, use Amend.</p>
      </header>

      {sent && (
        <div className="notice" role="status">
          <b>
            Sent. Received as {sent.reference} at {when(sent.receivedAt)}.
          </b>
          <span>Nothing more to do. The Board checks it against your PDF, and you can follow it below.</span>
        </div>
      )}

      {!state.upload.open ? (
        <p className="notice" role="status">
          You cannot send a draft now. {state.upload.reason}
        </p>
      ) : (
        <form onSubmit={send} className="grid gap-5" aria-label="Submit a draft resolution">
          <Step n={1} title="Prepare your PDF">
            <p className="m-0">
              It needs a title, the agenda, the main submitter, co-submitters, signatories and the clauses. Signatories must be at least one third of the delegations present; the main submitter does not count.
            </p>
            <details>
              <summary>See how to lay it out</summary>
              <p className="sample">{LAYOUT}</p>
            </details>
          </Step>
          <Step n={2} title="Choose the file">
            <div className="field">
              <label htmlFor="draft">Your draft (PDF, up to 15 MB)</label>
              <input id="draft" ref={file} type="file" accept="application/pdf,.pdf" onChange={(e) => { setChosen(e.target.files?.[0] ?? null); setProblem(null); setSent(null); }} />
            </div>
          </Step>
          <Step n={3} title="Send it">
            <p className="wrap-anywhere m-0">{chosen ? `${chosen.name}, ${size(chosen.size)}` : "Choose a file first."}</p>
            <Button type="submit" variant="live" disabled={!chosen || progress !== null}>
              {progress === null ? "Send to the Board" : "Sending"}
            </Button>
          </Step>
        </form>
      )}
      {progress !== null && (
        <label className="grid gap-1">
          <span>{progress < 100 ? `Sending, ${progress}%` : "Sent. Waiting for your receipt."}</span>
          <progress className="upload-progress" max={100} value={progress} />
        </label>
      )}
      {problem && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}

      <section aria-label="Your drafts" className="cards grid gap-3">
        <h2 className="editorial-heading">Your drafts</h2>
        {state.receipts.length === 0 && <p className="muted m-0">Nothing sent yet.</p>}
        {state.receipts.map((r) => (
          <Paper key={r.documentId} title={r.reference} aside={when(r.receivedAt)}>
            <p className="wrap-anywhere m-0 font-semibold">{r.title || r.fileName}</p>
            {r.step > 0 && (
              <ol className="progress-steps" aria-label="Progress">
                {STEPS.map((label, i) => (
                  <li key={label} data-done={i < r.step ? "" : undefined} aria-current={i + 1 === r.step ? "step" : undefined}>
                    {label}
                  </li>
                ))}
              </ol>
            )}
            <p className="m-0">{r.status}</p>
            {r.step === 3 && state.resolutions.some((x) => x.id === r.documentId) && (
              <a className="paper-link" href={`#resolution/${r.documentId}`}>
                Read it
              </a>
            )}
            <details>
              <summary className="muted text-sm">File details</summary>
              <p className="muted wrap-anywhere m-0 text-sm">
                {r.fileName}, {size(r.sizeBytes)}. File check {r.sha256.slice(0, 12)}
              </p>
            </details>
          </Paper>
        ))}
      </section>
    </>
  );
}
