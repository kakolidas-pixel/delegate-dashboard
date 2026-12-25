"use client";

import { useState } from "react";
import { queueInUse } from "@/lib/procedure/engine";
import { DEBATE_ROLES, type DebateRole, type Entry, type QueueName } from "@/lib/procedure/types";
import { Placard } from "../Placard";
import { Button } from "../ui";
import { POSTURE } from "./RollCall";
import { DelegationSelect } from "./pickers";
import { useDelegations, useProceedings } from "./Provider";

const TITLES: Record<QueueName, string> = { opening: "Opening speeches", consultation: "Consultation speakers", debate: "Formal debate speakers" };

export function Queue() {
  const { snapshot, send } = useProceedings();
  const { byId } = useDelegations();
  const [who, setWho] = useState<number | null>(null);
  const [role, setRole] = useState<DebateRole>("for");
  const p = snapshot.proceedings;
  const queue = queueInUse(p);
  if (!queue) return null;

  const list = p.queues[queue].filter((e) => e.status !== "removed");
  const waiting = list.filter((e) => e.status === "queued");
  const rest = list.filter((e) => e.status !== "queued");
  const debating = queue === "debate";
  const next = waiting.find((e) => POSTURE[byId.get(e.delegationId)?.attendance ?? "absent"] !== "absent");

  const row = (e: Entry) => {
    const d = byId.get(e.delegationId);
    if (!d) return null;
    const act = (type: "queue.remove" | "queue.skip" | "queue.restore") => void send({ type, queue, entryId: e.id });
    return (
      <li key={e.id} data-testid="queue-entry" data-delegation={d.code} data-status={e.status}>
        <Placard name={d.code} fullName={d.fullName} posture={e.status === "current" ? "floor" : POSTURE[d.attendance]} />
        <span>
          <b>{d.name}</b>
          <span className="muted">
            {" "}
            {e.role ? `${DEBATE_ROLES[e.role]} · ` : ""}
            {e === next ? "Next" : { queued: "Waiting", current: "Recognised", spoken: "Has spoken", skipped: "Skipped", removed: "" }[e.status]}
            {d.attendance === "absent" ? " · absent" : ""}
          </span>
        </span>
        <span className="row">
          {(e.status === "queued" || e.status === "skipped") && (
            <Button variant="quiet" aria-label={`Recognize ${d.name}`} onClick={() => void send({ type: "queue.recognize", queue, entryId: e.id })}>
              Recognize
            </Button>
          )}
          {e.status !== "spoken" && (
            <details className="more">
              <summary aria-label={`More for ${d.name}`}>More</summary>
              <div className="row">
          {e.status === "queued" && (
            <>
              <Button variant="quiet" aria-label={`Move ${d.name} up`} onClick={() => void send({ type: "queue.move", queue, entryId: e.id, by: -1 })}>
                Up
              </Button>
              <Button variant="quiet" aria-label={`Move ${d.name} down`} onClick={() => void send({ type: "queue.move", queue, entryId: e.id, by: 1 })}>
                Down
              </Button>
            </>
          )}
          {(e.status === "queued" || e.status === "current") && (
            <Button variant="quiet" aria-label={`Skip ${d.name}`} onClick={() => act("queue.skip")}>
              Skip
            </Button>
          )}
          {e.status === "skipped" && (
            <Button variant="quiet" aria-label={`Restore ${d.name}`} onClick={() => act("queue.restore")}>
              Restore
            </Button>
          )}
          <Button variant="quiet" aria-label={`Remove ${d.name}`} onClick={() => act("queue.remove")}>
            Remove
          </Button>
              </div>
            </details>
          )}
        </span>
      </li>
    );
  };

  return (
    <section aria-label="Speakers list" className="card panel">
      <h2 className="editorial-heading">{TITLES[queue]}</h2>
      <p className="muted m-0 text-sm">
        Waiting: {waiting.length}. Spoken: {list.filter((e) => e.status === "spoken").length}.
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (who === null) return;
          void send({ type: "queue.add", queue, delegationId: who, ...(queue === "debate" && { role }) }).then((ok) => ok && setWho(null));
        }}
      >
        <DelegationSelect id="queue-add" label="Add to the list" value={who} onChange={setWho} />
        {queue === "debate" && (
          <div className="field">
            <label htmlFor="queue-role">As</label>
            <select id="queue-role" value={role} onChange={(e) => setRole(e.target.value as DebateRole)}>
              {Object.entries(DEBATE_ROLES).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        )}
        <Button type="submit" variant="quiet" disabled={who === null}>
          Add speaker
        </Button>
      </form>
      {debating ? (
        <>
          {(
            [
              ["Submitters", ["main_submitter", "co_submitter"], undefined],
              ["For", ["for"], "for"],
              ["Against", ["against"], "against"],
            ] as const
          ).map(([title, roles, side]) => {
            const own = [...waiting, ...rest].filter((e) => (roles as readonly string[]).includes(e.role ?? "for"));
            return (
              <section key={title} aria-label={`${title} speakers`} className="grid gap-2">
                <div className="row">
                  <h3 className="m-0 font-semibold">{title}</h3>
                  {side && own.some((e) => e.status === "queued") && (
                    <Button variant="quiet" onClick={() => void send({ type: "queue.recognize", queue, role: side })}>
                      Next {side}
                    </Button>
                  )}
                </div>
                {own.length ? <ol className="queue">{own.map(row)}</ol> : <p className="muted m-0 text-sm">Nobody is listed.</p>}
              </section>
            );
          })}
        </>
      ) : list.length ? (
        <ol className="queue">{[...waiting, ...rest].map(row)}</ol>
      ) : (
        <p className="m-0">The list is empty.</p>
      )}
    </section>
  );
}
