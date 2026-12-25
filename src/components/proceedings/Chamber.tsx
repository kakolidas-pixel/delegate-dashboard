"use client";

import { useState } from "react";
import { STAGE_LABELS } from "@/lib/procedure/types";
import { waitingOnBoard } from "@/lib/procedure/waiting";
import { Button, Notice } from "../ui";
import { DebatePanel } from "../voting/DebatePanel";
import { Motions, Points } from "./Business";
import { Floor } from "./Floor";
import { useProceedings } from "./Provider";
import { Queue } from "./Queue";
import { FrontBench, RollCall } from "./RollCall";
import { Sessions } from "./Sessions";

const TABS = { floor: "Floor", motions: "Motions", points: "Points", delegations: "Delegations" } as const;
type Tab = keyof typeof TABS;

/** One thing at a time: the stage in hand, then a tab for each kind of business. */
export function Chamber() {
  const { snapshot, send } = useProceedings();
  const { session, proceedings: p, moves, counts } = snapshot;
  const [tab, setTab] = useState<Tab>("floor");
  const open = session?.status === "open";
  const early = p.stage === "opening" || p.stage === "roll_call";
  const { motions, points } = waitingOnBoard(p);
  const waiting = { floor: 0, motions, points, delegations: 0 };
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? "" : "s"}` : "");

  return (
    <div className="chamber-console">
      <div className="chamber-head">
        <div>
          <h1>The Chamber</h1>
          <p className="stage-title">{open ? STAGE_LABELS[p.stage] : session?.status === "suspended" ? "Suspended" : "Not sitting"}</p>
          {!open && <p className="muted">{session?.status === "suspended" ? "The session is suspended. Every clock is paused." : "No session is sitting."}</p>}
        </div>
        {open && (
          <section aria-label="Move the business" className="row">
            {p.consultation ? (
              <Button variant="live" onClick={() => void send({ type: "consultation.close" })}>
                Close the consultation
              </Button>
            ) : (
              moves.map((to, i) => (
                <Button key={to} variant={i === 0 && early ? "live" : "quiet"} onClick={() => void send({ type: "stage.move", to })}>
                  {to === "roll_call" ? "Take the roll call" : p.stage === "roll_call" && to === p.resumeStage ? `Return to ${STAGE_LABELS[to].toLowerCase()}` : `Move to ${STAGE_LABELS[to].toLowerCase()}`}
                </Button>
              ))
            )}
          </section>
        )}
      </div>
      {!open && <Sessions />}
      {open && !counts.quorum && !early && (
        <Notice live>
          Quorum lost. {counts.votingPresent} voting delegations are present and {counts.quorumNeeded} are needed. Votes and new business are blocked.
        </Notice>
      )}
      {open && p.stage === "roll_call" && (
        <div className="card">
          <RollCall />
        </div>
      )}
      {open && !early && (
        <>
          {motions + points > 0 && (tab === "floor" || tab === "delegations") && (
            <section className="waiting" aria-label="Waiting on you">
              <p>
                <strong>Waiting on you:</strong> {[count(motions, "motion"), count(points, "point")].filter(Boolean).join(", ")}
              </p>
              <Button onClick={() => setTab(motions ? "motions" : "points")}>Review</Button>
            </section>
          )}
          <DebatePanel />
          <div className="tabs" role="tablist" aria-label="Chamber business">
            {(Object.keys(TABS) as Tab[]).map((key) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
                {TABS[key]}
                {waiting[key] > 0 && <span className="count">{waiting[key]}</span>}
              </button>
            ))}
          </div>
          {/* The floor stays mounted so that its keys work from every tab. */}
          <div className="floor" hidden={tab !== "floor"}>
            <Floor />
            <Queue />
          </div>
          {tab === "motions" && <Motions />}
          {tab === "points" && <Points />}
        </>
      )}
      {(!open || early || tab === "delegations") && (
        <div className="card">
          <FrontBench />
        </div>
      )}
      {open && (
        <details className="disclosure">
          <summary>Sessions and agendas</summary>
          <Sessions />
        </details>
      )}
    </div>
  );
}
