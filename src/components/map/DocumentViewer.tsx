"use client";

/**
 * The documents at a place, read on the map. It holds identifiers only and looks
 * each one up in what the server last sent, so a withdrawn release disappears.
 */
import { useEffect, useRef, useState } from "react";
import type { Item } from "@/lib/crisis/views";
import { dateOf, relatedTo, wordsOf } from "@/lib/geo/documents";
import { reportFacts } from "../crisis/DomainView";
import { simulationLabel } from "../crisis/shared";
import { Button } from "../ui";

export function DocumentViewer({
  heading,
  documents,
  items,
  chosen,
  onChoose,
  onRelated,
  onClose,
  onEdit,
}: {
  heading: string;
  documents: Item[];
  items: Item[];
  chosen: string;
  onChoose: (id: string) => void;
  onRelated: (item: Item) => void;
  onClose: () => void;
  onEdit?: (id: string) => void;
}) {
  const [full, setFull] = useState(false);
  const sheet = useRef<HTMLElement>(null);
  const at = Math.max(0, documents.findIndex((d) => d.id === chosen));
  const doc = documents[at]!;
  const related = relatedTo(items, doc);
  const date = dateOf(doc);
  useEffect(() => sheet.current?.focus(), []);
  const facts = [
    date === null ? null : simulationLabel(date),
    typeof doc.data?.byline === "string" && doc.data.byline ? doc.data.byline : null,
    ...(doc.kind === "intelligence" ? reportFacts(doc).filter((f) => !date || f !== simulationLabel(date)) : []),
    doc.level === "full" ? null : `Disclosure: ${doc.level}`,
  ].filter(Boolean);

  return (
    <aside
      ref={sheet}
      tabIndex={-1}
      className={`world-viewer sheet white ${full ? "full" : ""}`}
      aria-label="Documents"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (full) setFull(false);
          else onClose();
        }
      }}
    >
      <div className="stock">
        <b>{heading}</b>
        <span>
          {at + 1} of {documents.length} (fictional)
        </span>
      </div>
      {documents.length > 1 && (
        <ol className="world-documents" aria-label="Documents here, oldest first">
          {documents.map((d) => (
            <li key={d.id}>
              <button type="button" aria-current={d.id === doc.id} onClick={() => onChoose(d.id)}>
                {d.title}
              </button>
            </li>
          ))}
        </ol>
      )}
      <article>
        <h3 className="editorial-heading">{doc.title}</h3>
        {facts.length > 0 && <p className="world-facts">{facts.join(" · ")}</p>}
        <p className="world-body">{wordsOf(doc)}</p>
      </article>
      {related.length > 0 && (
        <nav aria-label="Related">
          <b>Related</b>
          {related.map((r) => (
            <Button key={r.id} variant="quiet" onClick={() => onRelated(r)}>
              {r.title}
            </Button>
          ))}
        </nav>
      )}
      <div className="row">
        <Button variant="quiet" disabled={at === 0} onClick={() => onChoose(documents[at - 1]!.id)}>
          Earlier
        </Button>
        <Button variant="quiet" disabled={at === documents.length - 1} onClick={() => onChoose(documents[at + 1]!.id)}>
          Later
        </Button>
        <Button variant="quiet" onClick={() => setFull(!full)}>
          {full ? "Back to the map" : "Full screen"}
        </Button>
        {onEdit && (
          <Button variant="quiet" onClick={() => onEdit(doc.id)}>
            Edit
          </Button>
        )}
        <Button variant="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
    </aside>
  );
}
