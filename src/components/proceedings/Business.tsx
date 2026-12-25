"use client";

/** Motions, points of order and appeals, with their dispositions. */
import { useState } from "react";
import { waitingMotions } from "@/lib/procedure/engine";
import { formatClock } from "@/lib/time";
import { MOTION_LABELS, MOTION_SHORT, POINT_LABELS, type Motion, type MotionType, type Point, type PointType } from "@/lib/procedure/types";
import { Button } from "../ui";
import { DelegationSelect } from "./pickers";
import { useDelegations, useProceedings } from "./Provider";

const MOTION_STATUS: Record<Motion["status"], string> = {
  proposed: "Proposed",
  voting: "Voting",
  passed: "Carried",
  failed: "Failed",
  consensus: "Adopted by consensus",
  withdrawn: "Withdrawn",
  out_of_order: "Out of order",
  lapsed: "Lapsed at adjournment",
  superseded: "Not voted: another motion carried",
};
const POINT_STATUS: Record<Point["status"], string> = {
  raised: "Waiting",
  deferred: "Held until the speech ends",
  heard: "Heard, awaiting ruling",
  upheld: "Upheld",
  denied: "Not upheld",
  lapsed: "Lapsed at adjournment",
};

function Vote({ motion }: { motion: Motion }) {
  const { send } = useProceedings();
  const [votesFor, setFor] = useState("");
  const [votesAgainst, setAgainst] = useState("");
  const { eligible, needed } = motion.snapshot!;
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ type: "motion.record", motionId: motion.id, votesFor: Number(votesFor), votesAgainst: Number(votesAgainst) });
      }}
    >
      <span>
        {eligible} eligible, {needed} needed. No abstentions.
      </span>
      <div className="field count">
        <label htmlFor={`${motion.id}-for`}>For</label>
        <input id={`${motion.id}-for`} type="number" min={0} max={eligible} required autoFocus value={votesFor} onChange={(e) => setFor(e.target.value)} />
      </div>
      <div className="field count">
        <label htmlFor={`${motion.id}-against`}>Against</label>
        <input id={`${motion.id}-against`} type="number" min={0} max={eligible} required value={votesAgainst} onChange={(e) => setAgainst(e.target.value)} />
      </div>
      <Button type="submit">Record the result</Button>
    </form>
  );
}

const minutes = (seconds: number) => (seconds % 60 ? formatClock(seconds) : `${seconds / 60} min`);

/** The times a motion proposes, in words. */
function timesOf(m: Motion) {
  if (m.type === "moderated") return `${minutes(m.totalSeconds)} total, ${m.speakerSeconds}s each`;
  if (m.type === "unmoderated" || m.type === "lobbying") return `${minutes(m.totalSeconds)} total`;
  if (m.type === "round_robin") return `${m.speakerSeconds}s each`;
  if (m.times) return `main ${m.times.main_submitter ?? "–"}s, co ${m.times.co_submitter ?? "–"}s, for and against ${m.times.for_against ?? "–"}s`;
  return "";
}

export function Motions() {
  const { snapshot, send } = useProceedings();
  const { name } = useDelegations();
  const [type, setType] = useState<MotionType>("moderated");
  const [proposer, setProposer] = useState<number | null>(null);
  const [topic, setTopic] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const p = snapshot.proceedings;
  const d = { ...snapshot.durations, ...p.times };
  const order = waitingMotions(p);
  const voting = p.motions.find((m) => m.status === "voting");
  const past = p.motions.filter((m) => m.status !== "proposed" && m.status !== "voting").reverse();

  const number = (key: string, label: string, fallback: number) => (
    <div className="field count">
      <label htmlFor={`motion-${key}`}>{label}</label>
      <input id={`motion-${key}`} type="number" min={1} step="any" placeholder={String(fallback)} value={values[key] ?? ""} onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
    </div>
  );
  const given = (key: string, unit = 1) => (values[key] ? Math.round(Number(values[key]) * unit) : undefined);
  const times = () => {
    if (type === "moderated") return { totalSeconds: given("total", 60), speakerSeconds: given("each") };
    if (type === "unmoderated" || type === "lobbying") return { totalSeconds: given("total", 60) };
    if (type === "round_robin") return { speakerSeconds: given("each") };
    if (type === "formal_debate")
      return { times: { main_submitter: given("main") ?? d.main_submitter, co_submitter: given("co") ?? d.co_submitter, for_against: given("sides") ?? d.for_against } };
    return {};
  };

  return (
    <section aria-label="Motions" className="motions">
      <form
        className="card panel"
        aria-label="Raise a motion"
        onSubmit={(e) => {
          e.preventDefault();
          if (proposer === null) return;
          void send({ type: "motion.propose", motion: type, proposerId: proposer, topic, ...times() }).then((ok) => {
            if (!ok) return;
            setTopic("");
            setProposer(null);
            setValues({});
          });
        }}
      >
        <h2 className="editorial-heading">Raise a motion</h2>
        <fieldset className="tiles">
          <legend className="sr-only">Kind of motion</legend>
          {Object.entries(MOTION_SHORT).map(([key, label]) => (
            <label key={key}>
              <input type="radio" name="motion-type" value={key} checked={type === key} onChange={() => setType(key as MotionType)} />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="row">
          <DelegationSelect id="motion-proposer" label="Proposed by" value={proposer} onChange={setProposer} />
          <div className="field grow">
            <label htmlFor="motion-topic">Topic or wording</label>
            <input id="motion-topic" value={topic} maxLength={400} onChange={(e) => setTopic(e.target.value)} />
          </div>
        </div>
        <div className="row">
          {(type === "moderated" || type === "unmoderated") && number("total", "Total, minutes", d.consultation_total / 60)}
          {type === "lobbying" && number("total", "Total, minutes", d.lobbying / 60)}
          {type === "moderated" && number("each", "Per speaker, seconds", d.consultation_speaker)}
          {type === "round_robin" && number("each", "Per speaker, seconds", d.round_robin)}
          {type === "formal_debate" && (
            <>
              {number("main", "Main submitter, seconds", d.main_submitter)}
              {number("co", "Co-submitter, seconds", d.co_submitter)}
              {number("sides", "For and against, seconds", d.for_against)}
            </>
          )}
          <Button type="submit" variant="live" disabled={proposer === null}>
            Entertain motion
          </Button>
        </div>
      </form>

      <div className="card panel">
        <h2 className="editorial-heading">To vote, most disruptive first</h2>
        {voting && (
          <div className="motion-card" data-testid="motion" data-status="voting">
            <p className="m-0">
              <b>{MOTION_LABELS[voting.type]}</b> · {name(voting.proposerId)}
              {voting.topic && ` · ${voting.topic}`}
            </p>
            <p className="muted m-0 text-sm">{timesOf(voting)}</p>
            {snapshot.votes.open?.byBallot ? <p className="m-0">This vote is taken in the ballot panel above.</p> : <Vote motion={voting} />}
          </div>
        )}
        {!order.length && !voting && <p className="muted m-0">No motion is waiting.</p>}
        <ol className="motion-order">
          {order.map((m, i) => (
            <li key={m.id} className="motion-card" data-testid="motion" data-status={m.status}>
              <p className="m-0">
                <span className="rank">{i + 1}</span>
                <b>{MOTION_LABELS[m.type]}</b> · {name(m.proposerId)}
                {m.topic && ` · ${m.topic}`}
              </p>
              <p className="muted m-0 text-sm">{timesOf(m)}</p>
              <div className="row">
                <Button variant={i === 0 && !voting ? "plain" : "quiet"} onClick={() => void send({ type: "motion.openVote", motionId: m.id })}>
                  Open the vote
                </Button>
                <details className="more">
                  <summary>More</summary>
                  <div className="row">
                    <Button variant="quiet" disabled={i === 0} onClick={() => void send({ type: "motion.move", motionId: m.id, by: -1 })}>
                      Vote earlier
                    </Button>
                    <Button variant="quiet" disabled={i === order.length - 1} onClick={() => void send({ type: "motion.move", motionId: m.id, by: 1 })}>
                      Vote later
                    </Button>
                    <Button variant="quiet" onClick={() => void send({ type: "motion.consensus", motionId: m.id })}>
                      Adopt by consensus
                    </Button>
                    <Button variant="quiet" onClick={() => void send({ type: "motion.dismiss", motionId: m.id, as: "withdrawn" })}>
                      Withdrawn
                    </Button>
                    <Button variant="quiet" onClick={() => void send({ type: "motion.dismiss", motionId: m.id, as: "out_of_order" })}>
                      Out of order
                    </Button>
                  </div>
                </details>
              </div>
            </li>
          ))}
        </ol>
      </div>

      {past.length > 0 && (
        <div className="card panel">
          <h2 className="editorial-heading">Disposed of</h2>
          <ul className="records">
            {past.map((m) => (
              <li key={m.id} data-testid="motion" data-status={m.status}>
                <p className="m-0">
                  <b>{MOTION_LABELS[m.type]}</b> · {name(m.proposerId)}
                  {m.topic && ` · ${m.topic}`}
                </p>
                <p className="muted m-0 text-sm">
                  {MOTION_STATUS[m.status]}
                  {m.tally && m.snapshot && ` · ${m.tally.votesFor} for, ${m.tally.votesAgainst} against, ${m.snapshot.needed} needed`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function Points() {
  const { snapshot, send } = useProceedings();
  const { name } = useDelegations();
  const [type, setType] = useState<PointType>("substantive");
  const [who, setWho] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [rulings, setRulings] = useState<Record<string, string>>({});
  const p = snapshot.proceedings;

  return (
    <section aria-label="Points and appeals" className="card panel">
      <h2 className="editorial-heading">Points and appeals</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (who === null) return;
          void send({ type: "point.raise", point: type, delegationId: who, note }).then((ok) => {
            if (!ok) return;
            setNote("");
            setWho(null);
          });
        }}
      >
        <div className="field">
          <label htmlFor="point-type">Point</label>
          <select id="point-type" value={type} onChange={(e) => setType(e.target.value as PointType)}>
            {Object.entries(POINT_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <DelegationSelect id="point-who" label="Raised by" value={who} onChange={setWho} />
        <div className="field grow">
          <label htmlFor="point-note">Note</label>
          <input id="point-note" value={note} maxLength={400} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit" variant="quiet" disabled={who === null}>
          Record point
        </Button>
      </form>
      <ul className="records">
        {[...p.points].reverse().map((point) => (
          <li key={point.id} data-testid="point" data-status={point.status}>
            <p className="m-0">
              <b>{POINT_LABELS[point.type]}</b> · {name(point.delegationId)}
              {point.note && ` · ${point.note}`}
            </p>
            <p className="muted m-0 text-sm">
              {POINT_STATUS[point.status]}
              {point.ruling && ` · ${point.ruling}`}
            </p>
            {(point.status === "raised" || point.status === "deferred") && (
              <div className="row">
                <Button variant="quiet" onClick={() => void send({ type: "point.hear", pointId: point.id })}>
                  Hear the point
                </Button>
              </div>
            )}
            {point.status === "heard" && (
              <div className="row">
                <div className="field grow">
                  <label htmlFor={`${point.id}-ruling`}>Ruling</label>
                  <input id={`${point.id}-ruling`} value={rulings[point.id] ?? ""} maxLength={400} onChange={(e) => setRulings({ ...rulings, [point.id]: e.target.value })} />
                </div>
                <Button onClick={() => void send({ type: "point.rule", pointId: point.id, outcome: "upheld", ruling: rulings[point.id] ?? "" })}>Uphold</Button>
                <Button variant="quiet" onClick={() => void send({ type: "point.rule", pointId: point.id, outcome: "denied", ruling: rulings[point.id] ?? "" })}>
                  Do not uphold
                </Button>
              </div>
            )}
            {(point.status === "upheld" || point.status === "denied") && !p.appeals.some((a) => a.pointId === point.id) && (
              <div className="row">
                <Button variant="quiet" onClick={() => void send({ type: "appeal.raise", pointId: point.id, delegationId: point.delegationId, note: "" })}>
                  Appeal by {name(point.delegationId)}
                </Button>
              </div>
            )}
          </li>
        ))}
        {[...p.appeals].reverse().map((a) => (
          <li key={a.id} data-testid="appeal" data-status={a.status}>
            <p className="m-0">
              <b>Procedural appeal</b> · {name(a.delegationId)}
              {a.note && ` · ${a.note}`}
            </p>
            <p className="muted m-0 text-sm">
              {{ pending: "Pending", ruling_stands: "The ruling stands", ruling_overturned: "The ruling is overturned", withdrawn: "Withdrawn", lapsed: "Lapsed at adjournment" }[a.status]}
            </p>
            {a.status === "pending" && (
              <div className="row">
                <Button onClick={() => void send({ type: "appeal.decide", appealId: a.id, outcome: "ruling_stands" })}>Ruling stands</Button>
                <Button variant="quiet" onClick={() => void send({ type: "appeal.decide", appealId: a.id, outcome: "ruling_overturned" })}>
                  Overturn the ruling
                </Button>
                <Button variant="quiet" onClick={() => void send({ type: "appeal.decide", appealId: a.id, outcome: "withdrawn" })}>
                  Withdrawn
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
