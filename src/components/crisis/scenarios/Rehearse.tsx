"use client";

/** Checking, previewing, rehearsing and activating. */
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Issue } from "@/lib/crisis/scenario";
import type { ScenarioDesk, SelectedScenario } from "@/server/crisis/scenario-desk";
import type { Rehearsal } from "@/server/crisis/rehearsal";
import { Gavel } from "../../Gavel";
import { Button, Field, Notice } from "../../ui";
import { Items, simulationLabel } from "../shared";
import type { Control, Send } from "./ScenarioBuilder";

export function Check({ scenario, delegations, as, onPerspective }: { scenario: SelectedScenario; delegations: ScenarioDesk["delegations"]; as: string; onPerspective: (as: string) => void }) {
  const list = (issues: Issue[]) => (
    <ul className="records">
      {issues.map((i, n) => (
        <li key={n}>
          <b>{i.area}</b>: {i.message}
        </li>
      ))}
    </ul>
  );
  const { errors, warnings } = scenario.validation;
  return (
    <>
      <section className="panel" aria-label="Validation">
        <h2 className="editorial-heading">{errors.length ? `${errors.length} to put right before activation` : "Passes validation"}</h2>
        {list(errors)}
        {warnings.length > 0 && (
          <>
            <h3>Worth a look ({warnings.length})</h3>
            {list(warnings)}
          </>
        )}
      </section>
      <section className="panel" aria-label="Preview">
        <h2 className="editorial-heading">The opening world, as</h2>
        <div className="field">
          <label htmlFor="sc-as">Audience</label>
          <select id="sc-as" value={as} onChange={(e) => onPerspective(e.target.value)}>
            <option value="">Choose an audience</option>
            <option value="board">The Board</option>
            <option value="public">Public and projector</option>
            {delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <p className="muted m-0">What events hold back is not yet in it.</p>
        {scenario.preview?.problem && <Notice>{scenario.preview.problem}</Notice>}
        {scenario.preview && !scenario.preview.problem && <Items items={scenario.preview.items} empty="This audience is sent nothing." />}
      </section>
    </>
  );
}

export function Rehearse({ scenario, desk, busy, send, control }: { scenario: SelectedScenario; desk: ScenarioDesk; busy: boolean; send: Send; control: Control }) {
  const [rate, setRate] = useState("60");
  const [start, setStart] = useState(() => (scenario.config.simulationStart === null ? "2040-01-01T06:00" : new Date(scenario.config.simulationStart).toISOString().slice(0, 16)));
  const startAt = Date.parse(`${start}Z`);
  const mine = desk.rehearsals.filter((r) => r.scenarioId === scenario.id);
  const errors = scenario.validation.errors.length;

  return (
    <>
      <section className="panel" aria-label="Open a rehearsal">
        <p className="muted m-0">A rehearsal is a separate copy. No delegate or screen sees it. Faster than 1, its clock starts at once.</p>
        <div className="row">
          <Field id="r-start" label="Simulation starts (UTC)" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          <Field id="r-rate" label="Clock speed (×)" type="number" min="0.1" max="1000" value={rate} onChange={(e) => setRate(e.target.value)} />
          <Button disabled={busy || Number.isNaN(startAt)} onClick={() => send({ type: "rehearsal.open", scenarioId: scenario.id, simulationStart: startAt, rate: Number(rate) })}>
            Open a rehearsal
          </Button>
        </div>
        {desk.live && <p className="muted m-0">While “{desk.live.title}” is running, the Directorate&rsquo;s desks show the live crisis. Rehearsals are run from here and through test access.</p>}
      </section>
      {mine.map((r) => (
        <Run key={r.id} run={r} delegations={desk.delegations} busy={busy} send={send} control={control} />
      ))}
      <section className="panel" aria-label="Activate">
        <h2 className="editorial-heading">Activate the live crisis</h2>
        <p className="muted m-0">
          {desk.live ? `“${desk.live.title}” is already running.` : errors ? "Put the validation errors right first." : "Takes a fixed snapshot of the scenario as it is now. Later edits here do not reach it. The clock starts stopped and every channel closed."}
        </p>
        <Gavel label="Activate live" disabled={busy || Boolean(desk.live) || errors > 0 || Number.isNaN(startAt)} onConfirm={() => control({ type: "activate", scenarioId: scenario.id, mode: "live", simulationStart: startAt })} />
      </section>
    </>
  );
}

function Run({ run, delegations, busy, send, control }: { run: Rehearsal; delegations: ScenarioDesk["delegations"]; busy: boolean; send: Send; control: Control }) {
  const router = useRouter();
  const [who, setWho] = useState("");
  const target = { instanceId: run.id, expectedRevision: run.revision };
  const next = run.schedules.find((s) => s.status === "scheduled" && s.trigger === "simulation_time" && s.at !== null && s.at > run.simulation.time);
  const id = `run-${run.id}`;

  async function enter() {
    if (!(await control({ type: "channel.open", ...target, channel: "delegate_access" }))) return;
    if (await send({ type: "rehearsal.access", instanceId: run.id, delegationId: Number(who) })) router.push("/delegate/crisis");
  }
  async function openAll() {
    const channels = ["delegate_access", "directive", "communique", "press_release", "signature", "intelligence_sharing"] as const;
    for (const [i, channel] of channels.entries()) if (!(await control({ type: "channel.open", instanceId: run.id, expectedRevision: run.revision + i, channel }))) return;
  }

  return (
    <section className="panel" aria-label={`Rehearsal ${run.id}`}>
      <h2 className="editorial-heading">
        Rehearsal {run.id}: {run.status}
      </h2>
      <p className="m-0">
        {simulationLabel(run.simulation.time)}, {run.simulation.running ? `running at ${run.simulation.rate}×` : "clock stopped"}. {run.channelsOpen} channels open.
      </p>
      <div className="row">
        <Button variant="quiet" disabled={busy} onClick={() => control({ type: run.simulation.running ? "clock.pause" : "clock.start", ...target })}>
          {run.simulation.running ? "Stop clock" : "Start clock"}
        </Button>
        <Button variant="quiet" disabled={busy || !next} onClick={() => control({ type: "clock.set", ...target, time: next!.at!, rate: run.simulation.rate })}>
          Skip to next timed event
        </Button>
        <Button variant="quiet" disabled={busy || run.status !== "active"} onClick={openAll}>
          Open every channel
        </Button>
      </div>
      {run.schedules.length > 0 && (
        <ul className="records">
          {run.schedules.map((s) => (
            <li key={s.id}>
              <b>{s.title}</b>: {s.status === "review" ? `awaiting review. ${s.reason}` : s.status}
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <div className="field">
          <label htmlFor={id}>Test access as</label>
          <select id={id} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose a delegation</option>
            {delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <Button disabled={busy || !who || run.status !== "active"} onClick={enter}>
          Open its War Cabinet
        </Button>
        <Button variant="quiet" disabled={busy} onClick={() => send({ type: "rehearsal.leave" })}>
          Leave test access
        </Button>
      </div>
      <div className="row">
        <Gavel label="Reset to how it opened" disabled={busy} onConfirm={() => send({ type: "rehearsal.reset", instanceId: run.id, from: "snapshot" })} />
        <Gavel label="Reset from the scenario" disabled={busy} onConfirm={() => send({ type: "rehearsal.reset", instanceId: run.id, from: "scenario" })} />
        <Gavel label="Close rehearsal" disabled={busy} onConfirm={() => send({ type: "rehearsal.close", instanceId: run.id })} />
      </div>
    </section>
  );
}
