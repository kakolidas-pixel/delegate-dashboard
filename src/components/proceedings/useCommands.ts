"use client";

/** What the Chair can say right now, and why the rest cannot be said yet. */
import { queueInUse } from "@/lib/procedure/engine";
import type { Command } from "@/lib/procedure/commands";
import { STAGE_LABELS } from "@/lib/procedure/types";
import { useDelegations, useProceedings } from "./Provider";

export type Spoken = {
  text: string;
  reason?: string;
  run?: () => void;
  /** Entries the record cannot take back are handed to a two-press control. */
  gavel?: string;
};

export function useCommands(query = ""): Spoken[] {
  const { snapshot, send } = useProceedings();
  const { present } = useDelegations();
  const { session, proceedings: p, moves } = snapshot;
  const status = session?.status;
  const open = status === "open";
  const say = (command: Command) => () => void send(command);
  const shut = !session ? "There is no session." : status === "suspended" ? "The session is suspended." : "Open the session first.";

  const commands: Spoken[] = [
    status === "scheduled"
      ? { text: snapshot.committee.status === "not_opened" ? "opens the committee" : "opens the session", run: say({ type: "session.open" }) }
      : { text: "opens the session", reason: open ? "A session is open." : "Schedule a session in Settings." },
    {
      text: "takes the roll call",
      ...(open && moves.includes("roll_call") ? { run: say({ type: "stage.move", to: "roll_call" }) } : { reason: open ? "Not possible from this stage." : shut }),
    },
    ...(open
      ? moves.filter((to) => to !== "roll_call").map((to) => ({ text: `moves to ${STAGE_LABELS[to].toLowerCase()}`, run: say({ type: "stage.move", to }) }))
      : []),
  ];

  const queue = open ? queueInUse(p) : null;
  const clock = p.aside ? "aside" : p.floor ? "floor" : p.block ? "block" : null;
  if (open && clock && p[clock]!.status !== "ended") {
    const running = p[clock]!.status === "running";
    commands.push(
      { text: running ? "pauses the clock" : "starts the clock", run: say({ type: running ? "timer.pause" : "timer.start", target: clock }) },
      { text: "extends the time by 30 seconds", run: say({ type: "timer.extend", target: clock, seconds: 30 }) },
      { text: "ends the time", run: say({ type: "timer.end", target: clock }) },
    );
  }
  if (p.consultation && open) commands.push({ text: "closes the consultation", run: say({ type: "consultation.close" }) });
  if (queue) commands.push({ text: "calls the next speaker", run: say({ type: "queue.recognize", queue }) });

  if (query.trim().length >= 2) {
    for (const d of present) {
      const entry = queue ? p.queues[queue].find((e) => e.delegationId === d.id && (e.status === "queued" || e.status === "skipped")) : undefined;
      const text = `recognizes ${d.name} (${d.code})`;
      if (queue && entry) commands.push({ text, run: say({ type: "queue.recognize", queue, entryId: entry.id }) });
      else commands.push({ text, reason: queue ? "Not waiting in this speakers list." : "No speakers list is in use." });
    }
  }

  commands.push(
    status === "suspended"
      ? { text: "resumes the session", run: say({ type: "session.resume" }) }
      : { text: "suspends the session", ...(open ? { run: say({ type: "session.suspend" }) } : { reason: shut }) },
    {
      text: "adjourns the session",
      ...(open || status === "suspended" ? { run: say({ type: "session.adjourn" }), gavel: "Adjourn the session" } : { reason: shut }),
    },
  );
  return commands;
}
