"use client";

/** Region one: what will be heard, in the Board's order, then what is waiting and what is done. */
import { OUTCOMES } from "@/lib/amendment";
import { Button } from "../ui";
import { act, flags, isIncoming, isWaiting, type Item, type Resolution, type Send } from "./shared";

function Line({ a, selected, onSelect, lead }: { a: Item; selected: boolean; onSelect: (id: number) => void; lead?: string }) {
  return (
    <button type="button" className="desk-item" aria-current={selected || undefined} onClick={() => onSelect(a.id)}>
      <b>
        {lead && <span className="rank">{lead}</span>}Amendment {a.number}
      </b>
      <span>{a.proposer}</span>
      <span className="desk-summary">{a.summary}</span>
      {flags(a).length > 0 && <span className="desk-flags">{flags(a).join(" · ")}</span>}
    </button>
  );
}

export function Queue({ r, selected, onSelect, send }: { r: Resolution; selected: number | null; onSelect: (id: number) => void; send: Send }) {
  const waiting = r.amendments.filter(isWaiting);
  const incoming = r.amendments.filter(isIncoming);
  const done = r.amendments.filter((a) => !isWaiting(a) && !isIncoming(a));
  const order = waiting.map((a) => a.id);
  const suggested = r.suggestedOrder.map((s) => s.id);
  const follows = order.join() === suggested.join();

  return (
    <section aria-label="Consideration queue" className="panel card">
      <h2 className="editorial-heading">Consideration queue</h2>
      {waiting.length === 0 && <p className="muted m-0">Nothing admitted is waiting.</p>}
      <ol className="desk-queue">
        {waiting.map((a, i) => (
          <li key={a.id}>
            <Line a={a} lead={String(i + 1)} selected={a.id === selected} onSelect={onSelect} />
            <span className="desk-move">
              <Button variant="quiet" disabled={i === 0} aria-label={`Hear amendment ${a.number} earlier`} onClick={() => void send({ type: "move", by: -1, ...act(a) })}>
                ↑
              </Button>
              <Button variant="quiet" disabled={i === waiting.length - 1} aria-label={`Hear amendment ${a.number} later`} onClick={() => void send({ type: "move", by: 1, ...act(a) })}>
                ↓
              </Button>
            </span>
          </li>
        ))}
      </ol>
      {waiting.length > 1 && (
        <details className="disclosure">
          <summary>Suggested order{follows ? " (in use)" : ""}</summary>
          <ol className="m-0 pl-5 text-sm">
            {r.suggestedOrder.map((s) => (
              <li key={s.id}>
                Amendment {waiting.find((a) => a.id === s.id)?.number}. {s.reason}
              </li>
            ))}
          </ol>
          <p className="muted m-0 text-sm">Clause by clause, the most far-reaching first. The order is yours to set.</p>
          {!follows && (
            <Button variant="quiet" onClick={() => void send({ type: "reorder", documentId: r.id, order: suggested, seen: order })}>
              Use this order
            </Button>
          )}
        </details>
      )}

      {incoming.length > 0 && (
        <>
          <h3 className="desk-heading">Waiting for the Board ({incoming.length})</h3>
          <ul className="desk-queue">
            {incoming.map((a) => (
              <li key={a.id}>
                <Line a={a} selected={a.id === selected} onSelect={onSelect} />
              </li>
            ))}
          </ul>
        </>
      )}
      {done.length > 0 && (
        <details className="disclosure" open={done.some((a) => a.id === selected) || undefined}>
          <summary>Disposed of ({done.length})</summary>
          <ul className="desk-queue">
            {done.map((a) => (
              <li key={a.id}>
                <Line a={a} selected={a.id === selected} onSelect={onSelect} />
                <span className="text-sm">{a.consolidated ? a.note : a.outcome ? OUTCOMES[a.outcome] : "Declined"}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
