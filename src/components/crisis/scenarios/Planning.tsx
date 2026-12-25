"use client";

/** Narrative planning and the event timeline. Board only; neither selects or forces anything. */
import { useState } from "react";
import { TRIGGERS } from "@/lib/crisis/publication";
import type { Narrative } from "@/lib/crisis/scenario";
import type { SelectedScenario } from "@/server/crisis/scenario-desk";
import { Button, Field } from "../../ui";
import { titleOf } from "../directorate/DomainForm";
import { simulationLabel } from "../shared";
import type { Send } from "./ScenarioBuilder";

const LAYERS = [
  ["reality", "Underlying fictional reality"],
  ["publicAccount", "Public narrative"],
  ["nationalKnowledge", "National knowledge"],
  ["undisclosed", "Undisclosed developments"],
] as const;

export function NarrativePlan({ scenario, busy, send }: { scenario: SelectedScenario; busy: boolean; send: Send }) {
  const [plan, setPlan] = useState<Narrative>(scenario.narrative);
  const events = scenario.items.filter((i) => i.kind === "event");
  const thread = (i: number, patch: Partial<Narrative["threads"][number]>) => setPlan({ ...plan, threads: plan.threads.map((t, j) => (i === j ? { ...t, ...patch } : t)) });
  const area = (id: string, label: string, value: string, onChange: (v: string) => void) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );

  return (
    <form
      className="panel"
      aria-label="Narrative planning"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ type: "narrative.save", scenarioId: scenario.id, expectedRevision: scenario.revision, narrative: plan });
      }}
    >
      <p className="muted m-0">The Board&rsquo;s own notes. Delegates receive none of this. Branches are possibilities: none is chosen for you and there is no set ending.</p>
      {LAYERS.map(([key, label]) => (
        <div key={key}>{area(`n-${key}`, label, plan[key], (v) => setPlan({ ...plan, [key]: v }))}</div>
      ))}
      {plan.threads.map((t, i) => (
        <fieldset key={i}>
          <legend>Thread {i + 1}</legend>
          <Field id={`t-${i}`} label="Title" required value={t.title} onChange={(e) => thread(i, { title: e.target.value })} />
          {area(`t-${i}-premise`, "Premise", t.premise, (premise) => thread(i, { premise }))}
          {t.branches.map((b, k) => {
            const branch = (patch: Partial<typeof b>) => thread(i, { branches: t.branches.map((x, j) => (j === k ? { ...x, ...patch } : x)) });
            return (
              <fieldset key={k}>
                <legend>Branch {k + 1}</legend>
                <Field id={`b-${i}-${k}`} label="Title" required value={b.title} onChange={(e) => branch({ title: e.target.value })} />
                {area(`b-${i}-${k}-when`, "What might lead here", b.when, (when) => branch({ when }))}
                {area(`b-${i}-${k}-then`, "What might follow", b.then, (then) => branch({ then }))}
                {events.length > 0 && (
                  <details>
                    <summary>Prepared events ({b.eventIds.length})</summary>
                    {events.map((e) => (
                      <label key={e.id} className="check">
                        <input type="checkbox" checked={b.eventIds.includes(e.id)} onChange={(x) => branch({ eventIds: x.target.checked ? [...b.eventIds, e.id] : b.eventIds.filter((id) => id !== e.id) })} /> {titleOf(e)}
                      </label>
                    ))}
                  </details>
                )}
                <Button variant="quiet" onClick={() => thread(i, { branches: t.branches.filter((_, j) => j !== k) })}>
                  Remove branch
                </Button>
              </fieldset>
            );
          })}
          <div className="row">
            <Button variant="quiet" onClick={() => thread(i, { branches: [...t.branches, { title: "", when: "", then: "", eventIds: [] }] })}>
              Add a branch
            </Button>
            <Button variant="quiet" onClick={() => setPlan({ ...plan, threads: plan.threads.filter((_, j) => j !== i) })}>
              Remove thread
            </Button>
          </div>
        </fieldset>
      ))}
      <div className="row">
        <Button variant="quiet" onClick={() => setPlan({ ...plan, threads: [...plan.threads, { title: "", premise: "", branches: [] }] })}>
          Add a thread
        </Button>
        <Button type="submit" disabled={busy}>
          Save the plan
        </Button>
      </div>
    </form>
  );
}

export function Timeline({ scenario }: { scenario: SelectedScenario }) {
  const titles = new Map(scenario.items.map((i) => [i.id, titleOf(i)]));
  return (
    <section className="panel" aria-label="Event timeline">
      {scenario.config.simulationStart !== null && <p className="muted m-0">Opens at {simulationLabel(scenario.config.simulationStart)}.</p>}
      {!scenario.timeline.length && <p className="muted m-0">No events. Add them under Records, Events.</p>}
      <ol className="steps">
        {scenario.timeline.map((e) => (
          <li key={e.id}>
            <span>
              <b>{e.title}</b>
              {e.releases.length > 0 && `: publishes ${e.releases.map((id) => titles.get(id) ?? "a missing item").join(", ")}`}
            </span>
            <span>
              {e.trigger === "simulation_time" && e.at ? simulationLabel(e.at) : e.trigger === "conference_time" && e.at ? new Date(e.at).toLocaleString("en-US") : e.trigger === "conditional" ? `When: ${e.condition}` : TRIGGERS[e.trigger]}
              {!e.enabled && " (disabled)"}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
