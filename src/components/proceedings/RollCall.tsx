"use client";

import { useState } from "react";
import { ATTENDANCE_LABELS, type Attendance } from "@/lib/procedure/types";
import { Placard, type Posture } from "../Placard";
import { Button, Notice } from "../ui";
import { useDelegations, useProceedings } from "./Provider";
import { useShortcuts } from "./useShortcuts";

export const POSTURE: Record<Attendance, Posture> = { pending: "absent", absent: "absent", present: "present", present_voting: "voting" };
const MARKS: { status: Attendance; key: string }[] = [
  { status: "present", key: "P" },
  { status: "present_voting", key: "V" },
  { status: "absent", key: "A" },
  { status: "pending", key: "U" },
];

export function QuorumLine() {
  const { counts } = useProceedings().snapshot;
  return (
    <p className="m-0" data-testid="quorum">
      {counts.votingPresent} of {counts.registered} voting delegations present. {counts.presentAndVoting} present and voting. {counts.pending} pending.
    </p>
  );
}

/** Keyboard attendance: mark the delegation in hand and move to the next one still pending. */
export function RollCall() {
  const { snapshot, send } = useProceedings();
  const { onRoster } = useDelegations();
  const [chosen, setChosen] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const open = snapshot.session?.status === "open" || snapshot.session?.status === "suspended";
  const current = onRoster.find((d) => d.id === chosen) ?? onRoster.find((d) => d.attendance === "pending") ?? onRoster[0];

  const step = (by: number) => {
    const i = onRoster.findIndex((d) => d.id === current?.id);
    const next = onRoster[(i + by + onRoster.length) % onRoster.length];
    if (next) setChosen(next.id);
  };

  const mark = (status: Attendance) => {
    if (!open || !current || current.attendance === status || (status === "present_voting" && !current.voting) || (current.attendance === "present_voting" && status === "present")) return;
    void send({ type: "attendance.mark", delegationId: current.id, status, ...(note && { note }) }).then((ok) => ok && setNote(""));
    if (status === "pending") return setChosen(current.id);
    // A correction stays where it is; a first mark moves on to the next pending delegation.
    if (current.attendance !== "pending") return setChosen(current.id);
    const i = onRoster.findIndex((d) => d.id === current.id);
    const next = [...onRoster.slice(i + 1), ...onRoster.slice(0, i)].find((d) => d.attendance === "pending");
    setChosen(next?.id ?? current.id);
  };

  useShortcuts({
    p: () => mark("present"),
    v: () => mark("present_voting"),
    a: () => mark("absent"),
    u: () => mark("pending"),
    arrowdown: () => step(1),
    arrowright: () => step(1),
    arrowup: () => step(-1),
    arrowleft: () => step(-1),
  });

  if (!current) return <Notice>No delegations are registered. Add or import the roster in the Delegation Register.</Notice>;
  return (
    <section aria-label="Roll call" className="rollcall">
      <div className="rollcall-card">
        <Placard name={current.name} fullName={current.fullName} posture={POSTURE[current.attendance]} said={ATTENDANCE_LABELS[current.attendance]} width="min(300px, 100%)" />
      </div>
      <p className="m-0 text-xl font-semibold" data-testid="rollcall-current" aria-live="polite">
        {current.fullName}: {ATTENDANCE_LABELS[current.attendance]}
        {current.late ? " (arrived late)" : ""}
        {!current.voting && " · observer"}
      </p>
      <div className="row" role="group" aria-label={`Mark ${current.name}`}>
        {MARKS.map(({ status, key }) => (
          <Button
            key={status}
            variant={status === "pending" ? "quiet" : "plain"}
            disabled={!open || current.attendance === status || (status === "present_voting" && !current.voting) || (current.attendance === "present_voting" && status === "present")}
            onClick={() => mark(status)}
          >
            {ATTENDANCE_LABELS[status]} <kbd>{key}</kbd>
          </Button>
        ))}
      </div>
      <p className="muted m-0 text-sm">Arrow keys move through the roll. A change to a mark already made is recorded as a correction.</p>
      {current.attendance !== "pending" && (
        <div className="field max-w-md">
          <label htmlFor="correction-note">Note for the correction (optional)</label>
          <input id="correction-note" value={note} maxLength={400} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
      <QuorumLine />
    </section>
  );
}

/** Every delegation at once, in roll call order. Posture is status. */
export function Bench({ onChoose, chosen }: { onChoose?: (id: number) => void; chosen?: number | null }) {
  const { snapshot } = useProceedings();
  const { onRoster } = useDelegations();
  const floor = snapshot.proceedings.aside ?? snapshot.proceedings.floor;
  const speaking = floor && floor.status !== "ended" ? floor.delegationId : null;
  return (
    <ul className="bench">
      {onRoster.map((d) => {
        const posture = d.id === speaking ? "floor" : POSTURE[d.attendance];
        const card = (
          <Placard name={d.code} fullName={d.fullName} posture={posture} said={d.id === speaking ? "has the floor" : ATTENDANCE_LABELS[d.attendance]} width="100%" />
        );
        return (
          <li key={d.id} data-chosen={chosen === d.id || undefined}>
            {onChoose ? (
              <button type="button" className="bench-button" onClick={() => onChoose(d.id)} aria-pressed={chosen === d.id}>
                {card}
              </button>
            ) : (
              card
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The bench with attendance correction and late arrival under it. */
export function FrontBench() {
  const { snapshot, send } = useProceedings();
  const { byId } = useDelegations();
  const [chosen, setChosen] = useState<number | null>(null);
  const d = chosen === null ? undefined : byId.get(chosen);
  const open = snapshot.session?.status === "open" || snapshot.session?.status === "suspended";
  return (
    <section aria-labelledby="bench-title">
      <h2 id="bench-title" className="editorial-heading">
        Front bench
      </h2>
      <div className="mb-3 mt-1 text-sm">
        <QuorumLine />
      </div>
      <Bench onChoose={open ? (id) => setChosen((was) => (was === id ? null : id)) : undefined} chosen={chosen} />
      {d && !d.removed && (
        <div className="row mt-3" role="group" aria-label={`Attendance of ${d.name}`}>
          <b>{d.name}</b>
          {MARKS.map(({ status }) => (
            <Button
              key={status}
              variant="quiet"
              disabled={d.attendance === status || (status === "present_voting" && !d.voting) || (d.attendance === "present_voting" && status === "present")}
              onClick={() => void send({ type: "attendance.mark", delegationId: d.id, status }).then((ok) => ok && setChosen(null))}
            >
              {ATTENDANCE_LABELS[status]}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
