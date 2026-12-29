"use client";

/**
 * The original on the left, its structured text on the right. While a draft is
 * under verification the right side can be corrected; once verified it is read
 * only until a correction is opened.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { editTree, findClause, walk, type Edit } from "@/lib/resolution/tree";
import { DOCUMENT_STATUS, type Box, type Resolution } from "@/lib/resolution/types";
import type { DocumentCommand, DocumentDetail } from "@/server/documents/service";
import { DocumentAnalysisPanel } from "../ai/Analysis";
import { StructureReadings } from "../ai/Suggestions";
import { Gavel } from "../Gavel";
import { useProceedings } from "../proceedings/Provider";
import { Button, Heading } from "../ui";
import { ClauseEditor } from "./ClauseEditor";
import { History, Inspector, Metadata, Outline, Versions } from "./Panels";
import { PdfViewer } from "./PdfViewer";
import { PresentationBar, usePresentation } from "./Presentation";

const TABS = ["Text", "Details", "Warnings", "Analysis", "Versions", "Record"] as const;
type Tab = (typeof TABS)[number];
type Without<T> = T extends unknown ? Omit<T, "expectedRevision"> : never;

/** Where the cursor sits in the selected clause's wording, for splitting it. */
function caretIn(id: string | null) {
  const selection = window.getSelection();
  const text = id ? document.querySelector(`.clause-editor [data-clause="${id}"] > p`) : null;
  if (!selection?.anchorNode || !text?.contains(selection.anchorNode)) return 0;
  return selection.anchorOffset;
}

export function Workspace({ initial }: { initial: DocumentDetail }) {
  const { documentsTick, snapshot } = useProceedings();
  const [doc, setDoc] = useState(initial);
  const [draft, setDraft] = useState(initial.content);
  const [structure, setStructure] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<Box[]>([]);
  const [tab, setTab] = useState<Tab>("Text");
  const [problem, setProblem] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const caret = useRef(0);
  const state = useRef({ doc: initial, dirty: false });
  useEffect(() => {
    state.current = { doc, dirty };
  });
  const presentation = usePresentation(doc.id);

  /** Takes the server's copy. Unsaved work is never overwritten without saying so. */
  const take = useCallback((next: DocumentDetail, replace: boolean) => {
    if (!replace && state.current.dirty) {
      if (next.revision !== state.current.doc.revision) setProblem("Someone else changed this document. Your unsaved corrections are still here; discard them to see theirs.");
      return;
    }
    setDoc(next);
    setDraft(next.content);
    setDirty(false);
    setStructure((n) => n + 1);
  }, []);

  useEffect(() => {
    const id = window.setTimeout(async () => {
      const response = await fetch(`/api/eb/documents/${initial.id}`, { cache: "no-store" }).catch(() => null);
      if (response?.ok) {
        const next = ((await response.json()) as { document: DocumentDetail }).document;
        // Nothing new: leave the editor and its cursor alone.
        if (JSON.stringify(next) !== JSON.stringify(state.current.doc)) take(next, false);
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [documentsTick, snapshot.revision, initial.id, take]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function send(command: Without<DocumentCommand>) {
    const response = await fetch(`/api/eb/documents/${doc.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...command, expectedRevision: doc.revision }),
    }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { error?: string; document?: DocumentDetail } | null;
    setProblem(response?.ok ? null : (body?.error ?? "The server did not answer. Nothing was changed on this screen."));
    if (response?.ok && body?.document) {
      take(body.document, true);
      setConfirmed(false);
      setReason("");
    }
  }

  const change = useCallback((next: Resolution, redraw = false) => {
    setDraft(next);
    setDirty(true);
    if (redraw) setStructure((n) => n + 1);
  }, []);
  const edit = (e: Edit) => {
    if (!draft) return;
    const next = editTree(draft, e);
    if (next === draft) return setProblem(e.type === "split" ? "Put the cursor inside the wording, where the second clause should begin." : "That cannot be done to this clause.");
    setProblem(null);
    change(next, true);
  };
  const onText = useCallback((texts: Map<string, string>) => {
    setDraft((current) => {
      if (!current) return current;
      const next = structuredClone(current);
      for (const p of walk(next)) p.clause.text = texts.get(p.clause.id) ?? p.clause.text;
      return next;
    });
    setDirty(true);
  }, []);

  /** Choosing a clause brings the original to the place it was read from. */
  const select = useCallback(
    (id: string) => {
      setSelected(id);
      const source = draft && findClause(draft, id)?.clause.source;
      if (source) setFocus(source);
    },
    [draft],
  );
  const pick = (page: number, x: number, y: number) => {
    const hit = draft && walk(draft).find((p) => p.clause.source.some((b) => b.page === page && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h));
    if (!hit) return;
    select(hit.clause.id);
    document.querySelector(`.clause-editor [data-clause="${hit.clause.id}"]`)?.scrollIntoView({ block: "nearest" });
  };

  const editable = doc.status === "review" || doc.status === "correcting";
  const verified = doc.versions.length > 0;
  const placed = draft && selected ? findClause(draft, selected) : null;
  const src = `/api/documents/${doc.id}/file`;
  const blocking = doc.validation?.problems.filter((p) => p.severity === "blocks") ?? [];
  const notes = doc.validation?.problems.filter((p) => p.severity === "note") ?? [];
  const status = DOCUMENT_STATUS[doc.status];

  return (
    <div className="workbench">
      <header className="workbench-head">
        <Link href="/documents">Document Registry</Link>
        <Heading title={`${doc.reference}`} standfirst={`${draft?.title || doc.originalName}${doc.submittedBy ? `. Submitted by ${doc.submittedBy}` : ""}`} />
        <p className="m-0" data-testid="verification-status">
          <b>{status}.</b> {verified && `Version ${doc.versions.length}. `}
          {doc.correctionReason && `Correction: ${doc.correctionReason}`}
          {dirty && " Unsaved corrections."}
        </p>
        <a className="btn quiet" href={`${src}?download=1`} download>
          Download the original
        </a>
      </header>

      {problem && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}

      {verified && doc.status !== "withdrawn" && <PresentationBar presentation={presentation} clauseId={selected} drawing={drawing} setDrawing={setDrawing} />}

      <div className="split">
        <section className="sheet white split-original" aria-label="Original PDF">
          <div className="stock">
            <b>The original PDF</b>
            <span>Never changed. SHA-256 {doc.sha256.slice(0, 12)}</span>
          </div>
          <PdfViewer
            src={src}
            marks={focus}
            onFraming={presentation.onFraming}
            onPick={pick}
            onRegion={drawing && presentation.live ? (region) => { presentation.highlight({ region }); setDrawing(false); } : undefined}
          />
        </section>

        <section className="split-text" aria-label="Structured resolution">
          {!draft ? (
            <div className="panel">
              <p>{doc.status === "failed" ? doc.error : "The file is being read. This page updates by itself."}</p>
              {doc.status === "failed" && (
                <div className="row">
                  <Button onClick={() => void send({ type: "retry" })}>Read it again</Button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="row" role="tablist" aria-label="Structured resolution views">
                {TABS.map((t) => (
                  <Button key={t} variant="quiet" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                    {t}
                    {t === "Warnings" && ` (${doc.warnings.length + blocking.length + notes.length})`}
                  </Button>
                ))}
              </div>

              <div hidden={tab !== "Text"} className="text-view">
                <Outline content={draft} selected={selected} onSelect={select} />
                <div className="panel">
                  <div className="sheet blue">
                    <div className="stock">
                      <b>{doc.status === "approved" ? "Verified text" : "Transcription under verification"}</b>
                      <span>{editable ? "Correct wording here. Structure is changed below." : "Read only"}</span>
                    </div>
                    <div onKeyUp={() => (caret.current = caretIn(selected))} onMouseUp={() => (caret.current = caretIn(selected))}>
                      <ClauseEditor content={draft} structure={structure} editable={editable} selected={selected} onSelect={select} onText={onText} />
                    </div>
                  </div>
                  <Inspector placed={placed} editable={editable} caret={() => caret.current} onEdit={edit} />
                  {editable && (
                    <div className="row">
                      <Button variant="quiet" onClick={() => edit({ type: "append", section: "preamble" })}>
                        Add a preambulatory clause
                      </Button>
                      <Button variant="quiet" onClick={() => edit({ type: "append", section: "operative" })}>
                        Add an operative clause
                      </Button>
                    </div>
                  )}
                </div>
              </div>

              {tab === "Details" && <Metadata content={draft} roster={doc.roster} editable={editable} onChange={change} />}

              {tab === "Analysis" && <DocumentAnalysisPanel documentId={doc.id} refreshOn={doc.revision} />}

              {tab === "Warnings" && (
                <section aria-label="Extraction warnings" className="panel">
                  <h3>Before this can be verified</h3>
                  {blocking.length || notes.length ? (
                    <ul className="records">
                      {[...blocking, ...notes].map((p, i) => (
                        <li key={i}>
                          <span>
                            <b>{p.severity === "blocks" ? "Blocks approval. " : "Note. "}</b>
                            {p.message}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>Nothing blocks approval.</p>
                  )}
                  <h3>Found while reading the file</h3>
                  <ul className="records">
                    {doc.warnings.map((w, i) => (
                      <li key={i}>
                        {w.clauseId && findClause(draft, w.clauseId) ? (
                          <button type="button" className="link" onClick={() => { select(w.clauseId!); setTab("Text"); }}>
                            {w.message}
                          </button>
                        ) : (
                          <span>{w.message}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <StructureReadings documentId={doc.id} refreshOn={doc.revision} />
                </section>
              )}

              {tab === "Versions" && <Versions document={doc} />}
              {tab === "Record" && <History entries={doc.history} />}
            </>
          )}

          <div className="panel verification">
            {editable && (
              <>
                <div className="row">
                  <Button variant={dirty ? "live" : "quiet"} disabled={!dirty} onClick={() => draft && void send({ type: "save", content: draft })}>
                    Save corrections
                  </Button>
                  {dirty && (
                    <Button variant="quiet" onClick={() => { take(doc, true); setProblem(null); }}>
                      Discard unsaved
                    </Button>
                  )}
                  {doc.status === "correcting" && (
                    <Button variant="quiet" onClick={() => void send({ type: "discard" })}>
                      Abandon the correction
                    </Button>
                  )}
                </div>
                <label className="check">
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I have checked this text against the original PDF
                </label>
                {blocking.length > 0 && !dirty && (
                  <p className="m-0" data-testid="blocking">
                    {blocking[0]!.message}
                    {blocking.length > 1 && ` And ${blocking.length - 1} more, under Warnings.`}
                  </p>
                )}
                <Gavel label="Approve as verified" again="Press again to approve" disabled={dirty || !confirmed || blocking.length > 0} onConfirm={() => void send({ type: "approve", confirmed: true })} />
                {dirty && <p className="muted m-0">Save your corrections before approving.</p>}
              </>
            )}
            {doc.status === "approved" && (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send({ type: "correct", reason });
                }}
              >
                <div className="field grow">
                  <label htmlFor="reason">Reason for a correction</label>
                  <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
                <Button type="submit" variant="quiet">
                  Open a correction
                </Button>
              </form>
            )}
            {doc.status !== "withdrawn" && (
              <details className="disclosure">
                <summary>Withdraw this document</summary>
                <div className="field">
                  <label htmlFor="withdraw">Reason for withdrawal</label>
                  <input id="withdraw" value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
                <Gavel label="Withdraw the document" again="Press again to withdraw" onConfirm={() => void send({ type: "withdraw", reason })} />
              </details>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
