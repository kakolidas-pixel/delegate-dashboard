"use client";

/** Region two: the amendment in hand. Comparison, classification, deliberation and the decision. */
import { useState } from "react";
import { OUTCOMES } from "@/lib/amendment";
import { SceneRequest } from "@/lib/display/scenes";
import { formatClock } from "@/lib/time";
import { when } from "../delegate/shared";
import { Gavel } from "../Gavel";
import { DelegationSelect } from "../proceedings/pickers";
import { useProceedings, useRemaining } from "../proceedings/Provider";
import { useDisplay } from "../production/DisplayProvider";
import { Button, Paper } from "../ui";
import { act, Diff, isWaiting, type Item, type Resolution, type Send } from "./shared";

const SPEECHES = { justification: "Justification", contention: "Contention", for: "Speech for", against: "Speech against" } as const;

export function Comparison({ a }: { a: Item }) {
  const whole = a.operation === "replace" || a.operation === "delete";
  return (
    <div className="desk-compare">
      <Paper stock="pink" title={a.outcome === "adopted" ? "Before adoption" : a.position ? "Placed by" : "The working text"}>
        <p className="clause-text m-0 whitespace-pre-wrap">{a.originalText}</p>
      </Paper>
      <Paper stock="yellow" title={`Amendment ${a.number}, ${a.proposer}${a.observer ? " (observer)" : ""}`} aside={when(a.submittedAt)}>
        <p className="m-0 font-semibold">{a.summary}</p>
        {whole ? (
          <Diff from={a.originalText} to={a.proposedText} />
        ) : (
          <p className="clause-text m-0 whitespace-pre-wrap">
            <ins>{a.proposedText}</ins>
          </p>
        )}
        {a.subclauses > 0 && <p className="m-0 text-sm">This takes the {a.subclauses === 1 ? "subclause" : `${a.subclauses} subclauses`} with it.</p>}
        {a.note && <p className="m-0 text-sm">{a.note}</p>}
        <p className="m-0 text-sm">Justification: {a.justification}</p>
        {a.proposedText !== a.submittedWording && <p className="m-0 text-sm">As submitted: “{a.submittedWording}”</p>}
        {a.submittedPath.toLowerCase() && !a.summary.includes(a.submittedPath.toLowerCase()) && <p className="m-0 text-sm">Submitted as {a.submittedPath.toLowerCase()}.</p>}
      </Paper>
    </div>
  );
}

function Classification({ a, send }: { a: Item; send: Send }) {
  const [reason, setReason] = useState("");
  const adopted = a.outcome === "adopted";
  const mustBe = a.operation === "delete" && a.wholeClause;
  return (
    <fieldset className="desk-fieldset">
      <legend>Classification</legend>
      {adopted && (
        <div className="field">
          <label htmlFor="reason">Reason for correcting it</label>
          <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      )}
      <div className="row">
        {(["technical", "substantive"] as const).map((c) => (
          <Button
            key={c}
            variant="quiet"
            aria-pressed={a.classification === c}
            disabled={!!a.vote || (mustBe && c === "technical") || (adopted && reason.trim().length < 5)}
            onClick={() => void send({ type: "classify", classification: c, reason: reason.trim(), ...act(a) })}
          >
            {c === "technical" ? "Technical" : "Substantive"}
          </Button>
        ))}
        <span className="text-sm">
          {a.classification ? `Ruled ${a.classification} by ${a.classifiedBy}.` : mustBe ? "Deleting a whole clause is substantive." : "Not yet ruled. Needed before a vote."}
        </span>
      </div>
    </fieldset>
  );
}

function Clock() {
  const { snapshot, send } = useProceedings();
  const floor = snapshot.proceedings.floor;
  const left = useRemaining(floor);
  const person = snapshot.delegations.find((d) => d.id === floor?.delegationId);
  if (!floor?.kind.startsWith("amendment_") || floor.status === "ended") return null;
  return (
    <div className="row desk-clock" data-testid="desk-clock">
      <b className="digits">{formatClock(left)}</b>
      <span>
        {floor.label}: {person?.name}
      </span>
      {floor.status === "running" ? (
        <Button onClick={() => void send({ type: "timer.pause", target: "floor" })}>Pause</Button>
      ) : (
        <Button variant="live" onClick={() => void send({ type: "timer.start", target: "floor" })}>
          Start the clock
        </Button>
      )}
      <Button variant="quiet" onClick={() => void send({ type: "timer.extend", target: "floor", seconds: 15 })}>
        Add 15 s
      </Button>
      <Button variant="quiet" onClick={() => void send({ type: "timer.end", target: "floor" })}>
        End the speech
      </Button>
    </div>
  );
}

function Deliberation({ r, a, send }: { r: Resolution; a: Item; send: Send }) {
  const { snapshot, send: proceed } = useProceedings();
  const [speaker, setSpeaker] = useState<number | null>(null);
  const stage = snapshot.proceedings.stage;
  const presented = r.presented === a.id;

  if (stage !== "amendments")
    return (
      <div className="row">
        {snapshot.moves.includes("amendments") ? (
          <Button variant="live" onClick={() => void proceed({ type: "stage.move", to: "amendments" })}>
            Open amendment deliberations
          </Button>
        ) : (
          <span>Presentation and voting happen in amendment deliberations. The committee reaches them from formal debate.</span>
        )}
      </div>
    );
  return (
    <fieldset className="desk-fieldset">
      <legend>Deliberation</legend>
      {!presented ? (
        <div className="row">
          <Button variant="live" onClick={() => void send({ type: "present", ...act(a) })}>
            Present to the committee
          </Button>
        </div>
      ) : (
        <>
          <p className="m-0">Before the committee.</p>
          <Clock />
          {!a.vote && (
            <div className="row">
              <DelegationSelect id="speaker" label="Speaker" value={speaker} onChange={setSpeaker} />
              {(Object.keys(SPEECHES) as (keyof typeof SPEECHES)[]).map((speech) => (
                <Button key={speech} variant="quiet" disabled={!speaker} onClick={() => void proceed({ type: "amendment.speech", speech, delegationId: speaker! })}>
                  {SPEECHES[speech]}
                </Button>
              ))}
              <Button variant="quiet" onClick={() => void send({ type: "unpresent" })}>
                Take it down
              </Button>
            </div>
          )}
          <p className="muted m-0 text-sm">Questions and answers open from the Chamber while a speaker has the floor.</p>
        </>
      )}
    </fieldset>
  );
}

function Decision({ r, a, send }: { r: Resolution; a: Item; send: Send }) {
  const { snapshot } = useProceedings();
  const byBallot = !!snapshot.votes.open?.byBallot;
  const [votes, setVotes] = useState({ for: "", against: "", abstentions: "0" });
  const [acknowledged, setAcknowledged] = useState(false);
  const decide = (extra: { votes?: { for: number; against: number; abstentions: number }; consensus?: boolean }) =>
    void send({ type: "decide", expectedVersion: r.version, contextAcknowledged: acknowledged, ...extra, ...act(a) });
  const numbers = [votes.for, votes.against, votes.abstentions].map(Number);
  const counted = votes.for !== "" && votes.against !== "" && numbers.every((n) => Number.isInteger(n) && n >= 0);
  const ready = !!a.classification && !a.stale && (!a.contextChanged || acknowledged);

  return (
    <fieldset className="desk-fieldset">
      <legend>Decision</legend>
      {a.contextChanged && !a.vote && (
        <div className="notice">
          <p className="m-0">The clause has changed elsewhere since this was written. It now reads:</p>
          <p className="clause-text m-0">{a.clauseNow}</p>
          <label className="check">
            <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} /> The amendment is to be heard against the clause as it now reads
          </label>
        </div>
      )}
      {!a.vote ? (
        !a.classification ? (
          <p className="notice m-0" role="status">
            Classify this amendment above as <b>Technical</b> or <b>Substantive</b> before opening a vote or adopting by consensus.
          </p>
        ) : (
          <>
            <p className="muted m-0 text-sm">Open a vote for the committee to decide, or adopt by consensus if there is no objection.</p>
            <div className="row">
              <Button variant="live" disabled={!ready} onClick={() => void send({ type: "vote.open", contextAcknowledged: acknowledged, ...act(a) })}>
                Open the vote
              </Button>
              <Gavel label="Adopt by consensus" again="Press again to adopt" disabled={!ready} onConfirm={() => decide({ consensus: true })} />
            </div>
          </>
        )
      ) : (
        <>
          <p className="m-0">
            <b>
              {a.vote.needed} of {a.vote.eligible}
            </b>{" "}
            carry it. Simple majority of voting delegations present when the vote opened.
          </p>
          {byBallot && <p className="m-0">This vote is taken in the ballot panel.</p>}
          <div className="row" hidden={byBallot}>
            {(["for", "against", "abstentions"] as const).map((k) => (
              <div className="field count" key={k}>
                <label htmlFor={`votes-${k}`}>{k === "for" ? "For" : k === "against" ? "Against" : "Abstentions"}</label>
                <input id={`votes-${k}`} type="number" min={0} value={votes[k]} onChange={(e) => setVotes({ ...votes, [k]: e.target.value })} />
              </div>
            ))}
          </div>
          <div className="row">
            <Gavel label="Record the vote" again="Press again to record" disabled={!counted || byBallot} onConfirm={() => decide({ votes: { for: numbers[0]!, against: numbers[1]!, abstentions: numbers[2]! } })} />
            <Button variant="quiet" onClick={() => void send({ type: "vote.cancel", ...act(a) })}>
              Cancel the vote
            </Button>
          </div>
          <p className="muted m-0 text-sm">
            If it carries, the working text changes at once. {a.ifAdopted && `The integrity count would then be ${a.ifAdopted.affected} of ${r.integrity.operative}.`}
          </p>
        </>
      )}
    </fieldset>
  );
}

/** Publication on the wall is a separate, deliberate act. */
export function PutOnWall({ label, scene, params }: { label: string; scene: "result" | "scrapped" | "amendment_window" | "amendment"; params: Record<string, number> }) {
  const { run } = useDisplay();
  return <Gavel label={label} again="Press again to show" onConfirm={() => void run({ type: "take", request: SceneRequest.parse({ scene, params }) })} />;
}

export function Active({ r, a, send }: { r: Resolution; a: Item; send: Send }) {
  const closed = r.state.scrapped || r.state.finalVersion !== null;
  const open = !a.outcome && !a.consolidated && !closed;
  return (
    <section aria-label="Amendment in hand" className="panel card">
      <h2 className="editorial-heading">Amendment {a.number}</h2>
      {a.stale && (
        <p className="notice" role="status">
          Stale: the wording it quoted has changed since version {a.baseVersion}. It is not re-aimed.
          {a.clauseNow ? "" : " The clause has been removed."}
        </p>
      )}
      {a.mootIf.length > 0 && (
        <p className="notice" role="status">
          Would fall if amendment {a.mootIf.join(" or ")} is adopted first.
        </p>
      )}
      <Comparison a={a} />
      {a.stale && a.clauseNow && (
        <Paper stock="pink" title="The clause as it now reads" aside={`Version ${r.version}`}>
          <p className="clause-text m-0 whitespace-pre-wrap">{a.clauseNow}</p>
        </Paper>
      )}
      {a.outcome && (
        <div className="row">
          <p className="m-0">
            <b>
              {OUTCOMES[a.outcome]}
              {a.adoptedVersion ? `, version ${a.adoptedVersion}` : ""}.
            </b>{" "}
            {a.tally && (a.tally.consensus ? "By consensus." : `${a.tally.votesFor} for, ${a.tally.votesAgainst} against, ${a.tally.abstentions} abstaining; ${a.tally.needed} of ${a.tally.eligible} needed.`)}
          </p>
          {a.tally && <PutOnWall label="Publish the result on the wall" scene="result" params={{ amendmentId: a.id }} />}
        </div>
      )}
      {!closed && !a.consolidated && (!a.outcome || a.outcome === "adopted") && <Classification key={`${a.id}c`} a={a} send={send} />}
      {open && isWaiting(a) && (
        <>
          <Deliberation key={`${a.id}d`} r={r} a={a} send={send} />
          {r.presented === a.id && <Decision key={`${a.id}v`} r={r} a={a} send={send} />}
        </>
      )}
      {open && !a.vote && (
        <fieldset className="desk-fieldset">
          <legend>Other dispositions (without a vote)</legend>
          <p className="muted m-0 text-sm">Use these only if the amendment is declined by the Board, withdrawn, or declared not adopted without a vote.</p>
          <div className="row">
            {a.status !== "admitted" && (
              <Button disabled={a.stale} onClick={() => void send({ type: "admit", ...act(a) })}>
                Admit
              </Button>
            )}
            {a.status !== "declined" && (
              <Button variant="quiet" onClick={() => void send({ type: "decline", ...act(a) })}>
                Decline
              </Button>
            )}
            {isWaiting(a) && (
              <>
                <Gavel label="Publish: not adopted" again="Press again to publish" onConfirm={() => void send({ type: "outcome", outcome: "rejected", ...act(a) })} />
                <Gavel label="Publish: withdrawn" again="Press again to publish" onConfirm={() => void send({ type: "outcome", outcome: "withdrawn", ...act(a) })} />
              </>
            )}
          </div>
        </fieldset>
      )}
    </section>
  );
}
