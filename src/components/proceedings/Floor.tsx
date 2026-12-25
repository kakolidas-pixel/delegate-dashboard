"use client";

import { useRef, useState } from "react";
import { queueInUse } from "@/lib/procedure/engine";
import type { Timer } from "@/lib/procedure/timer";
import { totalMs } from "@/lib/procedure/timer";
import { DURATION_LABELS, type Durations } from "@/lib/procedure/types";
import { Gavel } from "../Gavel";
import { Placard } from "../Placard";
import { TimeField, TimerDigits } from "../TimeField";
import { Button } from "../ui";
import { DelegationSelect } from "./pickers";
import { useDelegations, useProceedings, useRemaining } from "./Provider";
import { useShortcuts } from "./useShortcuts";

type Target = "block" | "floor" | "aside";

function Controls({ timer, target, keys, gavel }: { timer: Timer; target: Target; keys?: boolean; gavel?: React.Ref<HTMLButtonElement> }) {
  const { send } = useProceedings();
  const running = timer.status === "running";
  const ended = timer.status === "ended";
  const key = (k: string) => keys && <kbd>{k}</kbd>;
  return (
    <div className="row" role="group" aria-label={`${timer.label} clock`}>
      <Button disabled={ended} onClick={() => void send({ type: running ? "timer.pause" : "timer.start", target })}>
        {running ? "Pause" : timer.status === "paused" ? "Resume" : "Start"} {key("Space")}
      </Button>
      <Button variant="quiet" disabled={ended} onClick={() => void send({ type: "timer.extend", target, seconds: 30 })}>
        Extend 30s {key("E")}
      </Button>
      <Button variant="quiet" disabled={ended} onClick={() => void send({ type: "timer.end", target })}>
        End {key("X")}
      </Button>
      <Gavel ref={gavel} label="Reset clock" again="Press again to reset" onConfirm={() => void send({ type: "timer.reset", target })} />
    </div>
  );
}

function Clock({ timer, size }: { timer: Timer | null; size: string }) {
  const left = useRemaining(timer);
  return (
    <TimeField left={timer ? left : 1} total={timer ? totalMs(timer) / 1000 : 1} paused={timer?.status !== "running"} className="floor-clock">
      <p className="m-0 font-semibold">
        {timer ? timer.label : "Nobody has the floor"}
        {timer && ` · ${{ ready: "ready", running: "running", paused: "paused", ended: "ended" }[timer.status]}`}
        {timer && left < 0 && " · over time"}
      </p>
      <TimerDigits seconds={left} className={size} />
    </TimeField>
  );
}

export function Floor() {
  const { snapshot, send } = useProceedings();
  const { name, byId } = useDelegations();
  const p = snapshot.proceedings;
  const active: Target | null = p.aside ? "aside" : p.floor ? "floor" : p.block ? "block" : null;
  const activeTimer = active ? p[active] : null;
  const gavel = useRef<HTMLButtonElement>(null);
  const [yieldTo, setYieldTo] = useState<number | null>(null);
  const [asker, setAsker] = useState<number | null>(null);
  const queue = queueInUse(p);
  const speaker = p.floor?.delegationId != null ? byId.get(p.floor.delegationId) : undefined;
  const inSpeech = p.floor?.status === "running" || p.floor?.status === "paused";

  useShortcuts({
    space: activeTimer && activeTimer.status !== "ended" ? () => void send({ type: activeTimer.status === "running" ? "timer.pause" : "timer.start", target: active! }) : undefined,
    n: queue ? () => void send({ type: "queue.recognize", queue }) : undefined,
    x: active && activeTimer?.status !== "ended" ? () => void send({ type: "timer.end", target: active }) : undefined,
    e: active && activeTimer?.status !== "ended" ? () => void send({ type: "timer.extend", target: active, seconds: 30 }) : undefined,
    c: p.aside ? () => void send({ type: "aside.close" }) : undefined,
    // The key arms the gavel; a second, deliberate press acts.
    r: activeTimer
      ? () => {
          gavel.current?.focus();
          gavel.current?.click();
        }
      : undefined,
  });

  return (
    <section aria-label="The floor" className="card panel">
      {p.block && (
        <div className="block">
          <Clock timer={p.block} size="text-[48px]" />
          {p.consultation?.topic && <p className="m-0">Topic: {p.consultation.topic}</p>}
          <Controls timer={p.block} target="block" keys={active === "block"} gavel={active === "block" ? gavel : undefined} />
          <SetTime name={p.consultation ? "consultation_total" : "lobbying"} unit="minutes" />
        </div>
      )}

      <div className="speaker">
        {speaker && <Placard name={speaker.name} fullName={speaker.fullName} posture={p.floor!.status === "ended" ? "present" : "floor"} width="min(260px, 100%)" />}
        <Clock timer={p.floor} size="text-[clamp(72px,9vw,132px)]" />
      </div>
      {p.floor && <Controls timer={p.floor} target="floor" keys={active === "floor"} gavel={active === "floor" ? gavel : undefined} />}

      {p.aside && (
        <div className="aside-clock">
          <p className="m-0 font-semibold">
            {p.aside.label} from {name(p.aside.delegationId)}
          </p>
          <Clock timer={p.aside} size="text-[56px]" />
          <Controls timer={p.aside} target="aside" keys gavel={gavel} />
          <Button onClick={() => void send({ type: "aside.close" })}>
            Close and return to the speech <kbd>C</kbd>
          </Button>
        </div>
      )}

      {queue && (
        <div className="row">
          <Button variant="live" onClick={() => void send({ type: "queue.recognize", queue })}>
            Next speaker <kbd>N</kbd>
          </Button>
        </div>
      )}

      {queue && (
        <div className="row" role="group" aria-label="Speaking times for this list">
          {queue === "opening" && <SetTime name="opening" />}
          {queue === "consultation" && <SetTime name={p.consultation?.type === "round_robin" ? "round_robin" : "consultation_speaker"} />}
          {queue === "debate" && (
            <>
              <SetTime name="main_submitter" />
              <SetTime name="co_submitter" />
              <SetTime name="for_against" />
            </>
          )}
        </div>
      )}

      {p.floor && !p.aside && (
        <details className="disclosure">
          <summary>Questions, points of information and contention</summary>
          <div className="row">
            <DelegationSelect id="asker" label="From" value={asker} onChange={setAsker} />
            {(
              [
                ["poi", "Point of information"],
                ["question", "Question"],
                ["answer", "Answer"],
                ["followup", "Allow follow-up"],
                ["contention", "Contention"],
              ] as const
            ).map(([kind, label]) => (
              <Button key={kind} variant="quiet" disabled={asker === null} onClick={() => void send({ type: "aside.open", kind, delegationId: asker! })}>
                {label}
              </Button>
            ))}
          </div>
        </details>
      )}

      {inSpeech && p.floor!.delegationId !== null && (
        <details className="disclosure">
          <summary>Yield the remaining time</summary>
          <div className="row">
            <Button variant="quiet" onClick={() => void send({ type: "speech.yield", to: "chair" })}>
              Yield to the Chair
            </Button>
            <Button variant="quiet" onClick={() => void send({ type: "speech.yield", to: "questions" })}>
              Yield to questions
            </Button>
            <DelegationSelect id="yield-to" label="Or to" value={yieldTo} onChange={setYieldTo} />
            <Button variant="quiet" disabled={yieldTo === null} onClick={() => void send({ type: "speech.yield", to: "delegation", delegationId: yieldTo! })}>
              Yield to delegation
            </Button>
          </div>
        </details>
      )}

      <details className="disclosure">
        <summary>Times for questions, points and contention</summary>
        <div className="row">
          <SetTime name="poi" />
          <SetTime name="question" />
          <SetTime name="answer" />
          <SetTime name="contention" />
          <SetTime name="amendment_justification" />
        </div>
      </details>

      <CustomTime />
    </section>
  );
}

/** A time the Chair can change where it is used. It applies to the clock in hand and those after it. */
function SetTime({ name, unit = "seconds" }: { name: keyof Durations; unit?: "seconds" | "minutes" }) {
  const { snapshot, send } = useProceedings();
  const scale = unit === "minutes" ? 60 : 1;
  const current = (snapshot.proceedings.times[name] ?? snapshot.durations[name]) / scale;
  const [value, setValue] = useState<string | null>(null);
  const label = `${DURATION_LABELS[name]}, ${unit}`;
  return (
    <form
      className="row set-time"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ type: "times.set", key: name, seconds: Math.round(Number(value) * scale) }).then((ok) => ok && setValue(null));
      }}
    >
      <div className="field count">
        <label htmlFor={`set-${name}`}>{label}</label>
        <input id={`set-${name}`} type="number" step="any" min={0.1} required value={value ?? String(Math.round(current * 100) / 100)} onChange={(e) => setValue(e.target.value)} />
      </div>
      {value !== null && (
        <Button type="submit" variant="quiet" aria-label={`Set ${label}`}>
          Set
        </Button>
      )}
    </form>
  );
}

function CustomTime() {
  const { send } = useProceedings();
  const [seconds, setSeconds] = useState(60);
  const [label, setLabel] = useState("");
  const [who, setWho] = useState<number | null>(null);
  return (
    <details className="disclosure">
      <summary>Custom speaking time</summary>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void send({ type: "timer.custom", seconds, delegationId: who, label });
        }}
      >
        <div className="field">
          <label htmlFor="custom-seconds">Seconds</label>
          <input id="custom-seconds" type="number" min={5} max={14400} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
        </div>
        <div className="field">
          <label htmlFor="custom-label">Label</label>
          <input id="custom-label" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <DelegationSelect id="custom-who" label="Speaker" value={who} onChange={setWho} none="No delegation" />
        <Button type="submit" variant="quiet">
          Set the clock
        </Button>
      </form>
    </details>
  );
}
