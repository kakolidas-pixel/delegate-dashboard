"use client";

/** Choosing what to amend: the clauses, each with one way in, then what you have sent. */
import { OUTCOMES, type PublicClause } from "@/lib/amendment";
import type { ResolutionView } from "@/lib/portal";
import { Proposal } from "./Resolution";
import { Deadline, Step } from "./shared";

const OWN = { submitted: "Waiting for the Board", admitted: "Admitted to the ledger", declined: "Not admitted by the Board" } as const;

function Choose({ items, documentId }: { items: PublicClause[]; documentId: number }) {
  return (
    <ul className="choose">
      {items.map((c, i) => (
        <li key={c.id} className="public-clause">
          <p className="clause-text m-0">
            {c.label && <b>{c.label} </b>}
            {c.text}
          </p>
          <a className="amend-link" href={`#amend/${documentId}/${c.id}`} aria-label={`Propose a change to clause ${c.label || i + 1}: ${c.text.slice(0, 40)}`}>
            Propose a change
          </a>
          {c.children.length > 0 && <Choose items={c.children} documentId={documentId} />}
        </li>
      ))}
    </ul>
  );
}

export function AmendPicker({ doc, offset }: { doc: ResolutionView; offset: number }) {
  return (
    <>
      <header className="grid gap-1">
        <p className="muted m-0">{doc.reference}</p>
        <h1 className="editorial-heading">{doc.title}</h1>
        <p className="m-0" data-testid="window">
          <Deadline window={doc.window} offset={offset} />
        </p>
        <a className="amend-link justify-self-start" href={`#resolution/${doc.id}`}>
          Read the whole resolution
        </a>
      </header>

      {doc.submission.open ? (
        <Step n={1} title="Choose the clause you want to change">
          {doc.operative.length > 0 && <Choose items={doc.operative} documentId={doc.id} />}
          {doc.preamble.length > 0 && (
            <details>
              <summary>Preambulatory clauses</summary>
              <Choose items={doc.preamble} documentId={doc.id} />
            </details>
          )}
        </Step>
      ) : (
        <p className="notice" role="status">
          You cannot propose an amendment to this resolution now. {doc.submission.reason}
        </p>
      )}

      {doc.own.length > 0 && (
        <section aria-label="Your amendments" className="grid gap-3">
          <h2 className="editorial-heading">Your amendments</h2>
          {doc.own.map((a) => (
            <Proposal key={a.id} a={a} heading={a.outcome ? OUTCOMES[a.outcome] : OWN[a.status]}>
              <p className="m-0 text-sm">Your justification: {a.justification}</p>
            </Proposal>
          ))}
        </section>
      )}
    </>
  );
}
