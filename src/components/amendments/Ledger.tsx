"use client";

/**
 * The amendment operations desk: one resolution at a time, in three regions.
 * The queue, the amendment in hand, and what bears on it.
 */
import { useCallback, useEffect, useState } from "react";
import type { AmendmentCommand, BoardLedger } from "@/server/legislation/board";
import { Deadline } from "../delegate/shared";
import { Gavel } from "../Gavel";
import { Monitor } from "../production/Monitor";
import { useProceedings } from "../proceedings/Provider";
import { useShortcuts } from "../proceedings/useShortcuts";
import { Button, EmptyState, Heading } from "../ui";
import { VotePanel } from "../voting/VotePanel";
import { Active, PutOnWall } from "./Active";
import { Inspector, Integrity } from "./Inspector";
import { Queue } from "./Queue";
import { isIncoming, isWaiting, type Resolution, type Send } from "./shared";

function Window({ r, offset, send }: { r: Resolution; offset: number; send: Send }) {
  const [minutes, setMinutes] = useState(15);
  const w = r.window;
  const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 240;
  return (
    <div className="row">
      <p className="m-0">
        <b>
          <Deadline window={w} offset={offset} />
        </b>
      </p>
      <div className="field count">
        <label htmlFor={`minutes-${r.id}`}>Minutes</label>
        <input id={`minutes-${r.id}`} type="number" min={1} max={240} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
      </div>
      {w ? (
        <>
          <Button variant="quiet" disabled={!valid} onClick={() => void send({ type: "window.extend", documentId: r.id, minutes, expectedRevision: w.revision })}>
            {w.open ? "Extend" : "Extend and reopen"}
          </Button>
          {w.open && <Gavel label="Close submissions" again="Press again to close" onConfirm={() => void send({ type: "window.close", documentId: r.id, expectedRevision: w.revision })} />}
          {w.open && <PutOnWall label="Show the window on the wall" scene="amendment_window" params={{ documentId: r.id }} />}
        </>
      ) : (
        <Button variant="live" disabled={!valid} onClick={() => void send({ type: "window.open", documentId: r.id, minutes })}>
          Open the submission window
        </Button>
      )}
    </div>
  );
}

function Desk({ r, offset, send }: { r: Resolution; offset: number; send: Send }) {
  const [chosen, setChosen] = useState<number | null>(null);
  const fallback = r.presented ?? r.amendments.find(isWaiting)?.id ?? r.amendments.find(isIncoming)?.id ?? r.amendments[0]?.id ?? null;
  const selected = r.amendments.some((a) => a.id === chosen) ? chosen : fallback;
  const a = r.amendments.find((x) => x.id === selected) ?? null;
  const listed = [...r.amendments.filter(isWaiting), ...r.amendments.filter(isIncoming)].map((x) => x.id);
  const step = (by: number) => {
    const next = listed[listed.indexOf(selected ?? -1) + by];
    if (next !== undefined) setChosen(next);
  };
  useShortcuts({ j: () => step(1), k: () => step(-1) });

  return (
    <section aria-label={r.reference} className="panel">
      <header className="panel card">
        <h2 className="editorial-heading">
          {r.reference} {r.title}
        </h2>
        <p className="muted m-0 text-sm">
          Working text, version {r.version}.{r.correcting && " A correction is open: verify or discard it before deliberating."} J and K move through the queue.
        </p>
        <Window r={r} offset={offset} send={send} />
      </header>
      <div className="desk">
        <Queue r={r} selected={selected} onSelect={setChosen} send={send} />
        {a ? (
          <Active r={r} a={a} send={send} />
        ) : (
          <section aria-label="Amendment in hand" className="panel card">
            <p className="muted m-0">Nothing submitted.</p>
          </section>
        )}
        <div className="panel">
          <Integrity r={r} a={a} send={send} />
          <Inspector r={r} a={a} send={send} />
          <Monitor />
        </div>
      </div>
    </section>
  );
}

export function Ledger({ initial }: { initial: BoardLedger }) {
  const { documentsTick, snapshot } = useProceedings();
  const [ledger, setLedger] = useState(initial);
  const [offset, setOffset] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);

  const take = useCallback((next: BoardLedger) => {
    setLedger(next);
    setOffset(next.now - Date.now());
  }, []);
  const refresh = useCallback(async () => {
    const response = await fetch("/api/eb/amendments", { cache: "no-store" }).catch(() => null);
    if (response?.ok) take((await response.json()) as BoardLedger);
  }, [take]);
  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    // A window can lapse with nothing to announce it.
    const every = window.setInterval(() => void refresh(), 15_000);
    return () => {
      window.clearTimeout(id);
      window.clearInterval(every);
    };
  }, [refresh, documentsTick, snapshot.revision]);

  const send = useCallback(
    async (command: AmendmentCommand) => {
      const response = await fetch("/api/eb/amendments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
      const body = (await response?.json().catch(() => null)) as (BoardLedger & { error?: string }) | null;
      if (body?.resolutions) take(body);
      setProblem(response?.ok ? null : (body?.error ?? "The server did not answer. Check the ledger before repeating the action."));
      return !!response?.ok;
    },
    [take],
  );

  const agenda = snapshot.session?.agendaId;
  const current =
    ledger.resolutions.find((r) => r.id === chosen) ??
    ledger.resolutions.find((r) => r.id === ledger.deliberating) ??
    ledger.resolutions.find((r) => r.agendaId === agenda) ??
    ledger.resolutions[0];

  return (
    <div className="panel">
      <Heading title="Amendment Ledger" standfirst="Admit what may be heard, set the order, rule on each and record the decision. Adoption changes the working text at once." />
      {problem && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}
      <VotePanel />
      {!current && <EmptyState title="No verified resolution">Approve a draft in the Document Registry first.</EmptyState>}
      {ledger.resolutions.length > 1 && (
        <div className="row" role="group" aria-label="Resolution">
          {ledger.resolutions.map((r) => (
            <Button key={r.id} variant="quiet" aria-pressed={r.id === current?.id} onClick={() => setChosen(r.id)}>
              {r.reference}
            </Button>
          ))}
        </div>
      )}
      {current && <Desk key={current.id} r={current} offset={offset} send={send} />}
    </div>
  );
}
