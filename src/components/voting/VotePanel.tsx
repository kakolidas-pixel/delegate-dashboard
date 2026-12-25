"use client";

/** The vote in hand, whatever is being voted on: how it is taken, the ballots, closing and confirming. */
import { useState } from "react";
import { carries } from "@/lib/majority";
import { CATEGORIES, CHOICES, METHODS, VISIBILITY, type Choice, type Method, type Visibility } from "@/lib/voting/rules";
import type { ActiveVote } from "@/server/voting/service";
import { Gavel } from "../Gavel";
import { Button } from "../ui";
import { useVotes, type SendVote } from "./useVotes";

export function HowTaken({ method, visibility, onChange, idPrefix }: { method: Method; visibility: Visibility; onChange: (m: Method, v: Visibility) => void; idPrefix: string }) {
  // Each way of voting allows only some kinds of ballot visibility.
  const allowed = (m: Method, v: Visibility) => !(m === "physical_individual" && v === "secret") && !(m === "physical_aggregate" && v === "public");
  return (
    <>
      <div className="field">
        <label htmlFor={`${idPrefix}-method`}>How it is taken</label>
        <select
          id={`${idPrefix}-method`}
          value={method}
          onChange={(e) => {
            const next = e.target.value as Method;
            onChange(next, allowed(next, visibility) ? visibility : "board");
          }}
        >
          {Object.entries(METHODS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="field grow">
        <label htmlFor={`${idPrefix}-visibility`}>Ballot visibility</label>
        <select id={`${idPrefix}-visibility`} value={visibility} onChange={(e) => onChange(method, e.target.value as Visibility)}>
          {Object.entries(VISIBILITY)
            .filter(([key]) => allowed(method, key as Visibility))
            .map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
        </select>
      </div>
    </>
  );
}

function Count({ vote, send }: { vote: ActiveVote; send: SendVote }) {
  const [values, setValues] = useState({ for: "", against: "", abstentions: "0", invalid: "0" });
  const numbers = [values.for, values.against, values.abstentions, values.invalid].map(Number);
  const ready = values.for !== "" && values.against !== "" && numbers.every((n) => Number.isInteger(n) && n >= 0);
  return (
    <div className="row">
      {(["for", "against", "abstentions", "invalid"] as const).map((k) => (
        <div className="field count" key={k}>
          <label htmlFor={`count-${k}`}>{{ for: "For", against: "Against", abstentions: "Abstentions", invalid: "Invalid ballots" }[k]}</label>
          <input id={`count-${k}`} type="number" min={0} max={vote.eligible} value={values[k]} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
        </div>
      ))}
      <Button
        variant="live"
        disabled={!ready}
        onClick={() => void send({ type: "vote.count", voteId: vote.id, expectedRevision: vote.revision, for: numbers[0]!, against: numbers[1]!, abstentions: numbers[2]!, invalid: numbers[3]! })}
      >
        Close with this count
      </Button>
    </div>
  );
}

function Electorate({ vote, send }: { vote: ActiveVote; send: SendVote }) {
  const recording = vote.method === "physical_individual" && vote.status === "open";
  return (
    <ul className="electorate" aria-label="Eligible delegations">
      {vote.electorate.map((v) => (
        <li key={v.id}>
          <span>
            <b>{v.name}</b>
            <span className="muted text-sm">
              {v.presentAndVoting && " · present and voting"}
              {v.left && " · marked absent since the vote opened, still eligible"}
            </span>
          </span>
          {recording ? (
            <span className="row" role="group" aria-label={`Ballot of ${v.name}`}>
              {(Object.keys(CHOICES) as Choice[])
                .filter((c) => c !== "abstain" || (vote.mayAbstain > 0 && !v.presentAndVoting))
                .map((c) => (
                  <Button key={c} variant="quiet" aria-pressed={v.choice === c} onClick={() => void send({ type: "vote.record", voteId: vote.id, delegationId: v.id, choice: v.choice === c ? null : c })}>
                    {c === "invalid" ? "Invalid" : CHOICES[c]}
                  </Button>
                ))}
            </span>
          ) : (
            <span>{v.choice ? CHOICES[v.choice] : v.voted ? "Voted" : vote.status === "open" ? "Not yet" : "No ballot"}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function VoteControls({ vote, send }: { vote: ActiveVote; send: SendVote }) {
  const act = { voteId: vote.id, expectedRevision: vote.revision };
  const t = vote.tally;
  const passes = t ? carries(t.for, vote.eligible, vote.needed) && vote.quorate !== false : false;
  const resolution = vote.category === "resolution";
  const byBallot = vote.method !== "physical_aggregate";
  return (
    <section aria-label="Vote in hand" className="card panel vote-panel">
      <h2 className="editorial-heading">{CATEGORIES[vote.category]} vote</h2>
      <p className="m-0 font-semibold">{vote.question}</p>
      <p className="m-0">
        {vote.majority}: <b>{vote.needed}</b> of <b>{vote.eligible}</b> eligible delegations. {vote.mayAbstain === 0 ? "No abstentions." : `${vote.mayAbstain} may abstain.`}
      </p>
      {vote.status === "open" && vote.received === 0 && (
        <div className="row">
          <HowTaken idPrefix="configure" method={vote.method} visibility={vote.visibility} onChange={(method, visibility) => void send({ type: "vote.configure", ...act, method, visibility })} />
        </div>
      )}
      {vote.limitation && <p className="notice">{vote.limitation}</p>}
      {vote.status === "open" && vote.method === "digital" && (
        <p className="m-0" role="status">
          <b>
            {vote.received} of {vote.eligible}
          </b>{" "}
          ballots received. They are counted when you close the ballot. Delegates need the portal and the Ballots switch open.
        </p>
      )}
      {byBallot && <Electorate vote={vote} send={send} />}
      {vote.status === "open" && vote.method === "physical_aggregate" && (resolution ? <Count vote={vote} send={send} /> : <p className="m-0 text-sm">Enter the count where the {vote.category === "amendment" ? "amendment" : "motion"} is.</p>)}
      {vote.status === "open" && byBallot && <Gavel label="Close the ballot" again="Press again to close" onConfirm={() => void send({ type: "vote.close", ...act })} />}
      {vote.status === "closed" && t && (
        <>
          <p className="m-0">
            <b>
              {t.for} for, {t.against} against.
            </b>{" "}
            {t.abstain} abstaining, {t.missing} with no ballot, {t.invalid} invalid. {passes ? "It carries." : "It does not carry."}
            {vote.quorate === false && " Quorum was lost before the ballot closed."}
          </p>
          <Gavel label="Confirm the result" again="Press again to confirm" onConfirm={() => void send({ type: "vote.confirm", ...act })} />
          <p className="muted m-0 text-sm">Nothing takes effect, and nothing is published, until you confirm. The wall shows a result only when you take it there.</p>
        </>
      )}
      <Gavel label="Cancel the vote" again="Press again to cancel" onConfirm={() => void send({ type: "vote.cancel", ...act })} />
    </section>
  );
}

export function VotePanel() {
  const { board, problem, send } = useVotes();
  return (
    <>
      {problem && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}
      {board?.active && <VoteControls key={board.active.id} vote={board.active} send={send} />}
    </>
  );
}
