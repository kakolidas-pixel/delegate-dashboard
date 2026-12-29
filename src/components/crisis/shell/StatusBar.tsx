"use client";

/** The controls that stay in reach in every workspace. */
import Link from "next/link";
import { useState } from "react";
import { STAGES, type Stage } from "@/lib/crisis/directorate";
import { STATUS_LABELS } from "@/lib/crisis/lifecycle";
import type { Control } from "@/server/crisis/instance";
import type { DirectorateStatus } from "@/server/crisis/directorate";
import { Button } from "../../ui";
import { useProceedings } from "../../proceedings/Provider";
import { Clocks, left, useServerNow } from "../shared";

export type Actions = {
  crisis: (command: Control) => void;
  blank: (on: boolean) => void;
  stage: (stage: Stage) => void;
  ai: (suspend: boolean) => void;
  backup: () => void;
};

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const size = (bytes: number | null) => (bytes === null ? "size unknown" : bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);
const AI_STATE = { unknown: "not yet checked", reachable: "reachable", unreachable: "unreachable" } as const;

export function assistanceWords(ai: DirectorateStatus["ai"]) {
  if (ai.suspended) return "suspended";
  if (!ai.enabled) return "switched off";
  return AI_STATE[ai.state];
}

/** What needs a chair to look, in words. Measured on the server except the connection, which is this screen's own. */
export function healthRows(status: DirectorateStatus, connected: boolean, now: number) {
  const { application: app, database: db, backup } = status.health;
  const tick = app.scheduler.lastTickAt;
  const scheduler = tick === null ? "not running" : app.scheduler.failed ? "last pass failed" : now - tick > 20_000 ? "stalled" : "running";
  return [
    { name: "Application", ok: scheduler === "running", words: `Version ${app.version}, up ${Math.floor(app.uptimeSeconds / 60)} min. Scheduler ${scheduler}.` },
    { name: "Database", ok: db.ok, words: db.ok ? `Answers and passes its check. ${db.applied ?? "?"} migrations, ${size(db.bytes)}.` : "Failed its check or is missing a migration. Do not rely on it; restore from a backup." },
    { name: "Connection", ok: connected, words: connected ? "Live link to the server." : "Lost. What is on screen may be out of date." },
    { name: "AI", ok: status.ai.suspended || !status.ai.enabled || status.ai.state !== "unreachable", words: `Assistance ${assistanceWords(status.ai)}. ${status.ai.pending} waiting, ${status.ai.running} running, ${status.ai.failed} failed.` },
    {
      name: "Backup",
      ok: backup.state === "current",
      words: backup.latest ? `Database copy of ${when.format(backup.latest.at)}, ${size(backup.latest.bytes)}${backup.state === "stale" ? ". Older than three hours" : ""}. Stored files are not in it.` : "No database backup exists.",
    },
  ];
}

export function StatusBar({ status, as, onPerspective, onSearch, busy, stale, actions }: { status: DirectorateStatus; as: string; onPerspective: (as: string) => void; onSearch: () => void; busy: boolean; stale: boolean; actions: Actions }) {
  const link = useProceedings().link;
  const now = useServerNow(status.now);
  const [minutes, setMinutes] = useState("");
  const c = status.instance;
  const running = c && c.status !== "concluded" ? c : null;
  const open = c?.channels.filter((r) => r.open) ?? [];
  const duration = Number(minutes) >= 1 ? Math.round(Number(minutes)) : undefined;
  const rows = healthRows(status, link !== "lost" && !stale, now ?? status.now);
  const wrong = rows.filter((r) => !r.ok);
  const act = (command: object) => running && actions.crisis({ instanceId: running.id, expectedRevision: running.revision, ...command } as Control);

  return (
    <div className="dir-bar" role="group" aria-label="Crisis controls">
      <div className="dir-bar-row">
        <div className="dir-fact">
          <span>Crisis{c?.rehearsal ? " (rehearsal)" : ""}</span>
          <b>{c ? STATUS_LABELS[c.status] : "Not activated"}</b>
        </div>
        {status.stage && (
          <div className="field">
            <label htmlFor="dir-stage">Stage (marker only)</label>
            <select id="dir-stage" value={status.stage.stage} disabled={busy || !running} onChange={(e) => actions.stage(e.target.value as Stage)}>
              {Object.entries(STAGES).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        )}
        {c && <Clocks serverNow={status.now} sim={c.simulation} />}
        <div className="dir-bar-actions">
          <div className="dir-fact">
            <span>Projector</span>
            <b>
              {status.projector.blank ? "Blanked" : "Showing"}, {status.projector.screens.length} {status.projector.screens.length === 1 ? "screen" : "screens"}
            </b>
          </div>
          <Button variant="quiet" disabled={busy} onClick={() => actions.blank(!status.projector.blank)}>
            {status.projector.blank ? "Restore wall" : "Blank wall"}
          </Button>
          {running &&
            (running.status === "active" ? (
              <Button variant="live" disabled={busy} onClick={() => actions.crisis({ type: "suspend", instanceId: running.id })}>
                Suspend crisis
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => act({ type: "resume" })}>
                Resume crisis
              </Button>
            ))}
        </div>
      </div>
      <div className="dir-bar-row dir-bar-tools">
        <details className="dir-pop">
          <summary className="btn quiet">
            Submissions: {open.filter((r) => r.channel !== "delegate_access").length} open
            {running && !running.channels.find((r) => r.channel === "delegate_access")?.open && ", access closed"}
          </summary>
          <div>
            {!running && <p className="muted m-0">No crisis is running.</p>}
            {running && (
              <>
                <div className="field">
                  <label htmlFor="dir-minutes">Minutes for a deadline (blank: none)</label>
                  <input id="dir-minutes" type="number" min="1" max="1440" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
                </div>
                <ul className="records">
                  {running.channels.map((r) => (
                    <li key={r.channel} className="row">
                      <span>
                        <b>{r.label}</b>: {r.open ? "open" : "closed"}
                        {r.open && r.remaining !== null && `, ${left(r.remaining)} held`}
                        {r.open && r.deadline !== null && now !== null && (now >= r.deadline ? ", deadline passed" : `, ${left(r.deadline - now)} left`)}
                      </span>
                      <span className="row">
                        <Button variant="quiet" aria-label={`${r.open ? "Reset" : "Open"} ${r.label}`} disabled={busy || running.status !== "active"} onClick={() => act({ type: "channel.open", channel: r.channel, minutes: duration })}>
                          {r.open ? "Reset" : "Open"}
                        </Button>
                        {r.open && r.deadline !== null && (
                          <Button variant="quiet" aria-label={`Extend ${r.label}`} disabled={busy || !duration} onClick={() => act({ type: "channel.extend", channel: r.channel, minutes: duration })}>
                            Extend
                          </Button>
                        )}
                        <Button variant="quiet" aria-label={`Close ${r.label}`} disabled={busy || !r.open} onClick={() => actions.crisis({ type: "channel.close", instanceId: running.id, channel: r.channel })}>
                          Close
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </details>
        <details className="dir-pop">
          <summary className="btn quiet">AI: {assistanceWords(status.ai)}</summary>
          <div>
            <p className="m-0">
              {status.ai.pending} waiting, {status.ai.running} running, {status.ai.failed} failed.
            </p>
            {status.ai.lastError && <p className="muted m-0">{status.ai.lastError}</p>}
            <p className="muted m-0">Everything here works without it.</p>
            <div className="row">
              <Button variant="quiet" disabled={busy} onClick={() => actions.ai(!status.ai.suspended)}>
                {status.ai.suspended ? "Resume assistance" : "Suspend assistance"}
              </Button>
              <Link href="/settings">AI settings</Link>
            </div>
          </div>
        </details>
        <details className="dir-pop">
          <summary className="btn quiet">{wrong.length ? `Health: check ${wrong.map((r) => r.name).join(", ")}` : "Health: all well"}</summary>
          <div>
            <ul className="records">
              {rows.map((r) => (
                <li key={r.name}>
                  <b>
                    {r.name}: {r.ok ? "well" : "needs a look"}
                  </b>
                  <p className="muted m-0">{r.words}</p>
                </li>
              ))}
            </ul>
            <Button variant="quiet" disabled={busy} onClick={actions.backup}>
              Back up the database now
            </Button>
          </div>
        </details>
        <div className="field dir-bar-view">
          <label htmlFor="dir-as">Viewing as</label>
          <select id="dir-as" value={as} onChange={(e) => onPerspective(e.target.value)}>
            <option value="">The Board</option>
            <option value="public">Public and projector</option>
            {status.delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <Button variant="quiet" onClick={onSearch} aria-keyshortcuts="/">
          Search <span className="key">/</span>
        </Button>
      </div>
    </div>
  );
}
