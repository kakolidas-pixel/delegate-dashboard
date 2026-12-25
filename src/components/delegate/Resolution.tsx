"use client";

/** Reading a resolution: its text and the admitted amendments. Proposing one is its own task. */
import { useState } from "react";
import { OUTCOMES, type PublicClause } from "@/lib/amendment";
import type { ResolutionView } from "@/lib/portal";
import { Paper } from "../ui";
import { Deadline } from "./shared";

function Clauses({ items }: { items: PublicClause[] }) {
  return (
    <>
      {items.map((c) => (
        <div key={c.id} className="public-clause" data-clause={c.id}>
          <p className="clause-text m-0">
            {c.label && <b>{c.label} </b>}
            {c.text}
          </p>
          {c.children.length > 0 && <Clauses items={c.children} />}
        </div>
      ))}
    </>
  );
}

type Entry = ResolutionView["ledger"][number];

export function Proposal({ a, heading, children }: { a: Omit<Entry, "proposer">; heading: string; children?: React.ReactNode }) {
  return (
    <Paper stock="yellow" title={`Amendment ${a.number}`} aside={heading}>
      <p className="m-0 font-semibold">{a.summary}</p>
      {a.stale && !a.outcome && <p className="m-0">Based on version {a.baseVersion}. The wording it refers to has changed.</p>}
      <p className="clause-text m-0 whitespace-pre-wrap">
        {a.operation === "insert" ? <span>After: {a.originalText}</span> : <del>{a.originalText}</del>}
      </p>
      {a.proposedText && (
        <p className="clause-text m-0 whitespace-pre-wrap">
          <ins>{a.proposedText}</ins>
        </p>
      )}
      {a.note && <p className="m-0 text-sm">{a.note}</p>}
      {children}
    </Paper>
  );
}

export function Resolution({ doc, offset }: { doc: ResolutionView; offset: number }) {
  const [view, setView] = useState<"verified" | "working">("working");
  return (
    <>
      <header className="grid gap-1">
        <p className="muted m-0">{doc.reference}</p>
        <h1 className="editorial-heading">{doc.title}</h1>
        <p className="m-0" data-testid="window">
          <Deadline window={doc.window} offset={offset} />
        </p>
        {doc.submission.open ? (
          <a className="btn live justify-self-start" href={`#amend/${doc.id}`}>
            Propose an amendment
          </a>
        ) : (
          <p className="muted m-0">{doc.submission.reason}</p>
        )}
        {(doc.disposition === "adopted" || doc.disposition === "rejected" || doc.disposition === "withdrawn") && (
          <p className="notice" role="status">
            This resolution has been {doc.disposition}.
          </p>
        )}
        {doc.disposition === "scrapped" && (
          <p className="notice live">This resolution has been scrapped: too many of its original operative clauses were changed. It will not be voted on.</p>
        )}
      </header>

      <div className="row" role="group" aria-label="Which text">
        <button type="button" className="btn quiet" aria-pressed={view === "working"} onClick={() => setView("working")}>
          Working text
        </button>
        <button type="button" className="btn quiet" aria-pressed={view === "verified"} onClick={() => setView("verified")}>
          Verified text
        </button>
      </div>
      <Paper stock={view === "working" ? "pink" : "blue"} title={view === "working" ? (doc.disposition === "final" ? "Final text" : "Working text") : "Verified text"} aside={view === "working" || !doc.registered ? `Version ${doc.version}` : "As registered"}>
        <div className="grid gap-3">
          {view === "working" && <p className="m-0 text-sm">{doc.registered ? "Adopted amendments are included." : "No amendment has been adopted, so this reads as the verified text."}</p>}
          <dl className="parties-list">
            {([["Main submitter", doc.mainSubmitters], ["Co-submitters", doc.coSubmitters], ["Signatories", doc.signatories]] as const).map(
              ([term, names]) =>
                names.length > 0 && (
                  <div key={term}>
                    <dt>{term}</dt>
                    <dd>{names.join(", ")}</dd>
                  </div>
                ),
            )}
          </dl>
          {doc.issuingBody && <p className="clause-text m-0">{doc.issuingBody}</p>}
          <Clauses items={view === "verified" && doc.registered ? doc.registered.preamble : doc.preamble} />
          <Clauses items={view === "verified" && doc.registered ? doc.registered.operative : doc.operative} />
        </div>
      </Paper>
      <section aria-label="Approved amendments" className="grid gap-3">
        <h2 className="editorial-heading">Approved amendments, in order of consideration</h2>
        {doc.ledger.length === 0 && <p className="muted m-0">None admitted yet.</p>}
        {doc.ledger.map((a, i) => (
          <Proposal key={a.id} a={a} heading={`${i + 1} of ${doc.ledger.length}`}>
            <p className="m-0 text-sm">
              Proposed by {a.proposer}. {a.outcome ? <b>{OUTCOMES[a.outcome]}</b> : "No outcome published."}
            </p>
          </Proposal>
        ))}
      </section>
    </>
  );
}
