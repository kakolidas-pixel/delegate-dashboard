"use client";

/** Region three: what bears on the amendment in hand, and the integrity of the resolution. */
import { useState } from "react";
import { RELATIONS, type Relation } from "@/lib/amendment";
import { FINDING_LABELS } from "@/lib/legislation/analysis";
import { AmendmentAnalysis } from "../ai/Analysis";
import { Materiality, Pair, useSuggestions } from "../ai/Suggestions";
import { Gavel } from "../Gavel";
import { Button } from "../ui";
import { PutOnWall } from "./Active";
import { act, isWaiting, type Item, type Resolution, type Send } from "./shared";

export function Integrity({ r, a, send }: { r: Resolution; a: Item | null; send: Send }) {
  const i = r.integrity;
  const { state } = r;
  return (
    <section aria-label="Integrity monitor" className="panel card" data-state={state.scrapped ? "scrapped" : i.state}>
      <h2 className="editorial-heading">Integrity monitor</h2>
      <p className="m-0" data-testid="integrity-count">
        <b className="desk-figure">
          {i.affected.length} of {i.operative}
        </b>{" "}
        original operative clauses substantively changed. Threshold {i.threshold}.
      </p>
      {i.affected.length > 0 && <p className="m-0 text-sm">Changed: {i.affected.map((c) => `clause ${c.label}${c.restored ? " (now reads as registered)" : ""}`).join(", ")}.</p>}
      {a?.ifAdopted && !a.outcome && (
        <p className="m-0 text-sm">
          If amendment {a.number} were adopted{a.classification === "technical" ? " as technical" : " as substantive"}: {a.ifAdopted.affected} of {i.operative}.
          {a.ifAdopted.state === "reached" && " That reaches the threshold."}
        </p>
      )}
      {state.scrapped ? (
        <>
          <p className="notice live">Scrapped by {state.scrappedBy}. It will not be put to a final vote.</p>
          <PutOnWall label="Show the outcome on the wall" scene="scrapped" params={{ documentId: r.id }} />
        </>
      ) : i.state === "reached" ? (
        <>
          <p className="notice live" role="alert">
            The threshold is reached. Final voting is blocked and no further amendment is adopted. Declare the resolution scrapped, or correct a classification made in error.
          </p>
          <Gavel label="Declare the resolution scrapped" again="Press again to declare" onConfirm={() => void send({ type: "scrap.declare", documentId: r.id, expectedRevision: state.revision })} />
        </>
      ) : i.state === "policy_needed" ? (
        <p className="notice live" role="alert">
          Final voting is blocked. Whether the threshold is reached depends on whether a restored clause still counts, and the Board has set no rule. Nothing has been assumed.
        </p>
      ) : state.disposition ? (
        <p className="m-0">
          <b>
            {{ adopted: "Adopted", rejected: "Rejected", withdrawn: "Withdrawn", scrapped: "Scrapped" }[state.disposition]}, at version {state.finalVersion}.
          </b>
        </p>
      ) : state.finalVersion ? (
        <p className="m-0">
          <b>Final text published, version {state.finalVersion}.</b>
        </p>
      ) : (
        <Gavel label="Publish the final text" again="Press again to publish" onConfirm={() => void send({ type: "final.publish", documentId: r.id, expectedVersion: r.version })} />
      )}
    </section>
  );
}

function Relations({ r, a, send }: { r: Resolution; a: Item; send: Send }) {
  const [chosen, setChosen] = useState<number[]>([]);
  const [relation, setRelation] = useState<Relation>("equivalent");
  const [wording, setWording] = useState(a.proposedText);
  const others = r.amendments.filter((o) => o.id !== a.id && !o.consolidated);
  const groups = r.groups.filter((g) => g.members.includes(a.number));
  const picked = others.filter((o) => chosen.includes(o.id));
  const canConsolidate = isWaiting(a) && !a.vote && picked.length > 0 && picked.every((o) => isWaiting(o) && !o.vote && o.targetId === a.targetId && o.position === a.position);
  const done = async (ok: Promise<boolean>) => {
    if (await ok) setChosen([]);
  };

  return (
    <>
      {groups.map((g) => (
        <div key={g.id} className="row">
          <span className="text-sm">
            <b>{RELATIONS[g.relation]}</b>: amendments {g.members.join(", ")}. {g.note} ({g.by})
          </span>
          <Button variant="quiet" aria-label={`Separate the grouping of amendments ${g.members.join(", ")}`} onClick={() => void send({ type: "ungroup", groupId: g.id })}>
            Separate
          </Button>
        </div>
      ))}
      {a.sources.length > 0 && !a.outcome && !a.vote && (
        <div className="row">
          <span className="text-sm">Consolidated from {a.sources.map((s) => `${s.number} (${s.proposer})`).join(", ")}.</span>
          <Button variant="quiet" onClick={() => void send({ type: "separate", leadId: a.id, expectedRevision: a.revision })}>
            Separate them
          </Button>
        </div>
      )}
      {others.length > 0 && (
        <details className="disclosure">
          <summary>Group or consolidate</summary>
          <fieldset className="options">
            <legend>With amendment {a.number}</legend>
            {others.map((o) => (
              <label key={o.id}>
                <input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} /> {o.number}, {o.proposer}
              </label>
            ))}
          </fieldset>
          <div className="row">
            <div className="field">
              <label htmlFor="relation">Relationship</label>
              <select id="relation" value={relation} onChange={(e) => setRelation(e.target.value as Relation)}>
                {Object.entries(RELATIONS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <Button variant="quiet" disabled={!picked.length} onClick={() => void done(send({ type: "group", documentId: r.id, relation, amendmentIds: [a.id, ...chosen] }))}>
              Record the grouping
            </Button>
          </div>
          {isWaiting(a) && (
            <>
              {a.operation !== "delete" && (
                <div className="field">
                  <label htmlFor="wording">Wording to be heard (amendment {a.number}’s unless you change it)</label>
                  <textarea id="wording" rows={3} value={wording} onChange={(e) => setWording(e.target.value)} />
                </div>
              )}
              <Button
                variant="quiet"
                disabled={!canConsolidate || (a.operation !== "delete" && !wording.trim())}
                onClick={() =>
                  void done(send({ type: "consolidate", leadId: a.id, expectedRevision: a.revision, sources: picked.map(act), wording: a.operation === "delete" ? undefined : wording.trim() }))
                }
              >
                Consolidate into amendment {a.number}
              </Button>
              <p className="muted m-0 text-sm">Only admitted proposals on the same clause and place. Submissions are kept as sent; nothing is merged for you.</p>
            </>
          )}
        </details>
      )}
    </>
  );
}

function Assistance({ r, a }: { r: Resolution; a: Item | null }) {
  // Asked again whenever a proposal changes, so an answer about old wording disappears.
  const { data, message, ask } = useSuggestions(r.id, `${r.version}:${r.amendments.map((x) => `${x.id}.${x.revision}`).join()}`);
  if (!data) return null;
  const { equivalence, conflict, materiality, retrieval } = data.features;
  const pairs = a ? data.pairs.filter((p) => p.a === a.number || p.b === a.number) : [];
  const answer = a ? data.materiality.find((m) => m.amendmentId === a.id)?.answer : undefined;
  const analysed = !!a && data.analysis.amendments.some((x) => x.amendmentId === a.id && x.items.length > 0);
  if (!equivalence && !conflict && !materiality && !retrieval && !analysed && data.pairs.length === 0) return null;
  const askMateriality = a && materiality && !a.stale && !a.outcome && (!answer || answer.status === "failed" || answer.status === "cancelled");
  return (
    <section aria-label="Comparison of proposals" className="panel">
      <h3 className="desk-heading">Local model</h3>
      {data.suspended && <p className="muted m-0">AI assistance is suspended.</p>}
      <div className="row">
        {retrieval && (
          <Button variant="quiet" disabled={data.suspended} onClick={() => void ask({ type: "analyse.related", documentId: r.id })}>
            Find related proposals
          </Button>
        )}
        {(equivalence || conflict) && (
          <Button variant="quiet" disabled={data.suspended} onClick={() => void ask({ type: "analyse.compare", documentId: r.id })}>
            Compare overlapping proposals
          </Button>
        )}
        {askMateriality && (
          <Button variant="quiet" disabled={data.suspended} aria-label={`Ask whether amendment ${a.number} is technical or substantive`} onClick={() => void ask({ type: "analyse.materiality", amendmentId: a.id })}>
            Ask: technical or substantive?
          </Button>
        )}
      </div>
      {message && (
        <p className="m-0" role="status">
          {message}
        </p>
      )}
      {a && <AmendmentAnalysis documentId={r.id} amendmentId={a.id} data={data} ask={ask} />}
      {answer && <Materiality answer={answer} />}
      {pairs.map((pair) => (
        <Pair key={`${pair.a}-${pair.b}`} pair={pair} />
      ))}
    </section>
  );
}

export function Inspector({ r, a, send }: { r: Resolution; a: Item | null; send: Send }) {
  const findings = a ? r.findings.filter((f) => f.aId === a.id || f.bId === a.id) : [];
  return (
    <section aria-label="Intelligence inspector" className="panel card">
      <h2 className="editorial-heading">Inspector</h2>
      {!a ? (
        <p className="muted m-0">Choose an amendment.</p>
      ) : (
        <>
          <p className="m-0 text-sm" data-testid="markers">
            {a.markers ? <>Legal words it changes. {a.markers}.</> : "No change detected in negation, obligation, discretion, scope, exception or condition words. Read it all the same."}
          </p>
          <ul className="records" data-testid="findings">
            {findings.map((f) => (
              <li key={`${f.aId}-${f.bId}`}>
                <b>
                  {FINDING_LABELS[f.type]}: amendment {f.a === a.number ? f.b : f.a}
                </b>
                <span className="text-sm">{f.basis}</span>
              </li>
            ))}
          </ul>
          {findings.length === 0 && <p className="muted m-0 text-sm">The text connects it to no other open proposal.</p>}
          <Relations key={a.id} r={r} a={a} send={send} />
        </>
      )}
      <Assistance r={r} a={a} />
    </section>
  );
}
