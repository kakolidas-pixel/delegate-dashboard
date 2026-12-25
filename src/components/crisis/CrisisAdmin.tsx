"use client";

import { useCallback, useEffect, useState } from "react";
import { STATUS_LABELS } from "@/lib/crisis/lifecycle";
import { INTERNET } from "@/lib/crisis/types";
import type { BoardView } from "@/server/crisis/view";
import { Gavel } from "../Gavel";
import { Button, Field, Notice } from "../ui";
import { Clocks, Items, left, useServerNow } from "./shared";

const POLICY = { unstated: "Not stated", permitted: "Permitted", not_permitted: "Not permitted" } as const;
/** datetime-local, read and written as UTC. */
const toInput = (ms: number) => new Date(ms).toISOString().slice(0, 16);

export function CrisisAdmin({ initial }: { initial: BoardView }) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [as, setAs] = useState("");
  const [start, setStart] = useState("2040-01-01T06:00");
  const [rate, setRate] = useState("1");
  const [minutes, setMinutes] = useState("");
  const now = useServerNow(view.now);
  const c = view.instance;
  const url = `/api/eb/crisis${as ? `?as=${as}` : ""}`;

  const refresh = useCallback(async () => {
    const response = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setView((await response.json()) as BoardView);
  }, [url]);
  useEffect(() => {
    const first = window.setTimeout(refresh, 0);
    const every = window.setInterval(refresh, 5000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [refresh]);

  async function send(command: object) {
    setBusy(true);
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (BoardView & { error?: string }) | null;
    if (response?.ok && body) {
      setView(body);
      setError(null);
    } else {
      setError(body?.error ?? "The server did not answer. Nothing may have changed.");
      await refresh();
    }
    setBusy(false);
  }
  const act = (type: string, extra: object = {}) => c && send({ type, instanceId: c.id, expectedRevision: c.revision, ...extra });
  const startAt = Date.parse(`${start}Z`);
  const duration = Number(minutes) > 0 ? Math.round(Number(minutes)) : undefined;
  const running = c && c.status !== "concluded" ? c : null;

  return (
    <div className="chamber-console">
      {error && <Notice>{error}</Notice>}

      {!running && (
        <section className="panel" aria-label="Activate a crisis">
          <h2 className="editorial-heading">{c ? "The last crisis has concluded" : "No crisis is running"}</h2>
          {view.scenarios.length === 0 ? (
            <p className="muted">No scenario has been prepared. Write one in the Scenario Builder.</p>
          ) : (
            <>
              <div className="row">
                <Field id="start" label="Simulation starts (UTC)" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
              </div>
              <ul className="records">
                {view.scenarios.map((s) => (
                  <li key={s.id}>
                    <p className="m-0 font-semibold">{s.title}</p>
                    <p className="muted m-0">{s.description}</p>
                    <div className="row">
                      <Gavel label="Activate" disabled={busy || Number.isNaN(startAt)} onConfirm={() => send({ type: "activate", scenarioId: s.id, mode: "live", simulationStart: startAt })} />
                      <Button variant="quiet" disabled={busy || Number.isNaN(startAt)} onClick={() => send({ type: "activate", scenarioId: s.id, mode: "rehearsal", simulationStart: startAt })}>
                        Open a rehearsal
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {c && (
        <section className="panel" aria-label="State">
          <h2 className="editorial-heading">
            {c.title}: {STATUS_LABELS[c.status]}
            {c.mode === "rehearsal" && " (rehearsal: delegates and the screen see nothing of it)"}
          </h2>
          <Clocks serverNow={view.now} sim={c.simulation} />
          <p className="muted m-0">
            {c.entities} objects in the world, {c.worldRevision} committed changes, {c.drafts.length} open drafts.
          </p>
          {running && (
            <div className="row">
              {c.status === "active" ? (
                <Button variant="live" disabled={busy} onClick={() => send({ type: "suspend", instanceId: c.id })}>
                  Suspend crisis
                </Button>
              ) : (
                <Button disabled={busy} onClick={() => act("resume")}>
                  Resume crisis
                </Button>
              )}
              <Gavel label="Conclude crisis" disabled={busy} onConfirm={() => act("conclude")} />
            </div>
          )}
        </section>
      )}

      {running && (
        <>
          <section className="panel" aria-label="Simulation clock">
            <h2 className="editorial-heading">Simulation clock</h2>
            <div className="row">
              <Button disabled={busy || (!c!.simulation.running && c!.status !== "active")} onClick={() => act(c!.simulation.running ? "clock.pause" : "clock.start")}>
                {c!.simulation.running ? "Stop clock" : "Start clock"}
              </Button>
              <Field id="set" label="Set to (UTC)" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
              <Field id="rate" label="Speed (×)" type="number" min="0.1" max="1000" step="0.1" value={rate} onChange={(e) => setRate(e.target.value)} />
              <Button variant="quiet" disabled={busy || Number.isNaN(startAt)} onClick={() => act("clock.set", { time: startAt, rate: Number(rate) })}>
                Set clock
              </Button>
              <Button variant="quiet" onClick={() => setStart(toInput(c!.simulation.time))}>
                Read current time
              </Button>
            </div>
          </section>

          <section className="panel" aria-label="Channels">
            <h2 className="editorial-heading">Channels</h2>
            <p className="muted m-0">Crisis access is its own switch. Opening or closing the Delegate Portal does not affect it.</p>
            <div className="row">
              <Field id="minutes" label="Minutes for a new deadline" help="Blank: no deadline" type="number" min="1" max="1440" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </div>
            <ul className="records">
              {c!.channels.map((r) => (
                <li key={r.channel} className="row">
                  <span>
                    <b>{r.label}</b>: {r.open ? "open" : "closed"}
                    {r.open && r.remaining !== null && `, ${left(r.remaining)} held`}
                    {r.open && r.deadline !== null && now !== null && (now >= r.deadline ? ", deadline passed" : `, ${left(r.deadline - now)} left`)}
                  </span>
                  <span className="row">
                    <Button variant="quiet" disabled={busy || c!.status !== "active"} onClick={() => act("channel.open", { channel: r.channel, minutes: duration })}>
                      {r.open ? "Reset" : "Open"}
                    </Button>
                    {r.open && r.deadline !== null && (
                      <Button variant="quiet" disabled={busy || !duration} onClick={() => act("channel.extend", { channel: r.channel, minutes: duration })}>
                        Extend
                      </Button>
                    )}
                    <Button variant="quiet" disabled={busy || !r.open} onClick={() => send({ type: "channel.close", instanceId: c!.id, channel: r.channel })}>
                      Close
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
            <div className="field">
              <label htmlFor="internet">Internet use during the crisis</label>
              <select id="internet" value={c!.internet} disabled={busy} onChange={(e) => act("internet", { policy: e.target.value })}>
                {INTERNET.map((p) => (
                  <option key={p} value={p}>
                    {POLICY[p]}
                  </option>
                ))}
              </select>
              <span className="help">A notice to delegates. It controls no access.</span>
            </div>
          </section>
        </>
      )}

      {c && c.status !== "concluded" && (
        <section className="panel" aria-label="Perspective">
          <h2 className="editorial-heading">See the world as</h2>
          <div className="field">
            <label htmlFor="as">Audience</label>
            <select id="as" value={as} onChange={(e) => setAs(e.target.value)}>
              <option value="">Choose an audience</option>
              <option value="public">Public and projector</option>
              {view.delegations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          {as && c.perspective && <Items items={c.perspective} empty="This audience is sent nothing." />}
        </section>
      )}
    </div>
  );
}
