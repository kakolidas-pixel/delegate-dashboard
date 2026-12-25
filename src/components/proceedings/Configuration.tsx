"use client";

import { useState } from "react";
import { DURATION_LABELS, type Durations } from "@/lib/procedure/types";
import { Button } from "../ui";
import { useProceedings } from "./Provider";
import { Sessions } from "./Sessions";

function AgendaTitle({ id, code, title }: { id: number; code: string; title: string }) {
  const { send } = useProceedings();
  const [value, setValue] = useState(title);
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ type: "agenda.rename", agendaId: id, title: value });
      }}
    >
      <div className="field grow">
        <label htmlFor={`agenda-${id}`}>Agenda {code}</label>
        <input id={`agenda-${id}`} value={value} maxLength={200} required onChange={(e) => setValue(e.target.value)} />
      </div>
      <Button type="submit" variant="quiet" disabled={value === title}>
        Rename agenda {code}
      </Button>
    </form>
  );
}

function SpeakingTimes() {
  const { snapshot, send } = useProceedings();
  const [edits, setEdits] = useState<Partial<Durations>>({});
  const values = { ...snapshot.durations, ...edits };
  return (
    <form
      className="panel"
      aria-label="Speaking times"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ type: "settings.durations", durations: values }).then((ok) => ok && setEdits({}));
      }}
    >
      <h2 className="editorial-heading">Speaking times, in seconds</h2>
      <p className="muted m-0 text-sm">A change applies to clocks set from now on. A clock already on the floor keeps its time.</p>
      <div className="times">
        {(Object.keys(DURATION_LABELS) as (keyof Durations)[]).map((key) => (
          <div className="field" key={key}>
            <label htmlFor={`time-${key}`}>{DURATION_LABELS[key]}</label>
            <input id={`time-${key}`} type="number" min={5} max={14400} required value={values[key]} onChange={(e) => setEdits({ ...edits, [key]: Number(e.target.value) })} />
          </div>
        ))}
      </div>
      <div>
        <Button type="submit" variant="quiet" disabled={!Object.keys(edits).length}>
          Save speaking times
        </Button>
      </div>
    </form>
  );
}

export function Configuration() {
  const { agendas } = useProceedings().snapshot;
  return (
    <div className="chamber-console mb-6">
      <Sessions />
      <section aria-label="Agendas" className="panel">
        <h2 className="editorial-heading">Agendas</h2>
        {agendas.map((a) => (
          <AgendaTitle key={`${a.id}-${a.title}`} {...a} />
        ))}
      </section>
      <SpeakingTimes />
    </div>
  );
}
