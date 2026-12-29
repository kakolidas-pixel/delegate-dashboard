"use client";

/** Formal debate on one resolution: its steps, in the usual order, any of which the Board may go to. */
import Link from "next/link";
import { useState } from "react";
import { DEBATE_STEPS, type DebateStep } from "@/lib/procedure/types";
import type { Method, Visibility } from "@/lib/voting/rules";
import type { VoteBoard } from "@/server/voting/service";
import { Gavel } from "../Gavel";
import { useProceedings } from "../proceedings/Provider";
import { Button } from "../ui";
import { useVotes, type SendVote } from "./useVotes";
import { HowTaken, VoteControls } from "./VotePanel";

type Resolution = VoteBoard["resolutions"][number];

const DISPOSED = { adopted: "Adopted", rejected: "Rejected", withdrawn: "Withdrawn", scrapped: "Scrapped" } as const;

const GUIDE: Record<DebateStep, string> = {
  introduction: "The wall introduces the resolution and its submitters.",
  presentation: "The wall shows the original document.",
  main_speech: "Next speaker calls the main submitter.",
  co_speeches: "Next speaker calls the co-submitters in order.",
  for_against: "Add delegations for and against. Next speaker alternates between the sides.",
  window: "Open, extend or close the submission window in the Amendment Ledger.",
  review: "Admit, decline and order the amendments in the Amendment Ledger.",
  deliberation: "Present and decide each amendment in the Amendment Ledger.",
  integrity: "Check the count of substantively changed clauses before the final vote.",
  voting: "Open the vote, or record adoption by consensus. Two thirds of the eligible delegations carry it.",
  disposition: "The resolution has been disposed of. Publish the result from Production if a vote was taken.",
};

function FinalVote({ r, send }: { r: Resolution; send: SendVote }) {
  const [how, setHow] = useState<[Method, Visibility]>(["digital", "public"]);
  if (r.blocked) return <p className="notice live">{r.blocked}</p>;
  if (r.waiting || r.window?.open)
    return <p className="notice">{r.window?.open ? "The submission window is still open." : `${r.waiting} amendment${r.waiting === 1 ? " is" : "s are"} still to be disposed of in the Amendment Ledger.`}</p>;
  return (
    <div className="row">
      <HowTaken idPrefix="final" method={how[0]} visibility={how[1]} onChange={(m, v) => setHow([m, v])} />
      <Button variant="live" onClick={() => void send({ type: "resolution.vote", documentId: r.id, method: how[0], visibility: how[1] })}>
        Open the final vote
      </Button>
      <Gavel label="Adopt by consensus" again="Press again to adopt" onConfirm={() => void send({ type: "resolution.consensus", documentId: r.id })} />
    </div>
  );
}

function Withdraw({ r, send }: { r: Resolution; send: SendVote }) {
  const [reason, setReason] = useState("");
  return (
    <details className="disclosure">
      <summary>Record the resolution as withdrawn</summary>
      <div className="row">
        <div className="field grow">
          <label htmlFor="withdraw-reason">Why it is withdrawn</label>
          <input id="withdraw-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </div>
        <Gavel label="Record as withdrawn" again="Press again. This is final" disabled={reason.trim().length < 5} onConfirm={() => void send({ type: "resolution.withdraw", documentId: r.id, reason })} />
      </div>
    </details>
  );
}

export function ActiveVoteControls() {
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

export function DebatePanel({ compact = false }: { compact?: boolean }) {
  const { snapshot, send: proceed } = useProceedings();
  const { board, problem, send } = useVotes();
  const [chosen, setChosen] = useState<number | null>(null);
  const p = snapshot.proceedings;
  const inDebate = ["formal_debate", "amendments", "voting"].includes(p.stage) || !!p.debate;
  const r = board?.resolutions.find((x) => x.id === p.debate?.documentId);
  const others = board?.resolutions.filter((x) => x.agendaId === snapshot.session?.agendaId && !x.disposition && x.id !== p.debate?.documentId) ?? [];
  const steps = Object.keys(DEBATE_STEPS) as DebateStep[];
  const step = p.debate?.step;
  const next = step && steps[steps.indexOf(step) + 1];
  const go = (to: DebateStep) => void proceed({ type: "debate.step", step: to });

  if (!inDebate || !board) return null;

  return (
    <section aria-label="Formal debate" className={compact ? "margin-debate panel" : "card panel"}>
      {problem && !compact && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}
      {!compact && board?.active && <VoteControls key={board.active.id} vote={board.active} send={send} />}
      <h2 className="editorial-heading">{r ? `${r.reference} ${r.title}` : "Formal debate"}</h2>
      {r && step && (
        <>
          <p className="muted m-0 text-sm">
            Working text, version {r.version}. Main submitter: {r.main.join(", ") || "none"}. Co-submitters: {r.co.join(", ") || "none"}.
            {r.disposition && ` ${DISPOSED[r.disposition]}.`}
          </p>
          <ol className={compact ? "debate-steps debate-steps-compact" : "debate-steps"}>
            {steps.map((s) => (
              <li key={s}>
                <button type="button" aria-current={s === step ? "step" : undefined} onClick={() => go(s)}>
                  {DEBATE_STEPS[s]}
                </button>
              </li>
            ))}
          </ol>
          <p className="m-0 text-sm">{GUIDE[step]}</p>
          {["window", "review", "deliberation"].includes(step) && (
            <Link href="/amendments" className="btn quiet justify-self-start">
              Open the Amendment Ledger
            </Link>
          )}
          {step === "presentation" && (
            <Link href={`/documents/${r.id}`} className="btn quiet justify-self-start">
              Turn pages and highlight from the document
            </Link>
          )}
          {step === "integrity" && <p className={r.blocked ? "notice live" : "notice"}>{r.blocked ?? `${r.integrity} It may go to the final vote.`}</p>}
          {step === "voting" && !board.active && !r.disposition && <FinalVote r={r} send={send} />}
          <div className="row">
            {next && !r.disposition && next !== "disposition" && (
              <Button onClick={() => go(next)}>Next: {DEBATE_STEPS[next]}</Button>
            )}
            <Button variant="quiet" onClick={() => void proceed({ type: "debate.close" })}>
              Take it off the floor
            </Button>
          </div>
          {!r.disposition && !board.active && <Withdraw r={r} send={send} />}
        </>
      )}
      {others.length ? (
        <div className="row">
          <div className="field grow">
            <label htmlFor="debate-resolution">{r ? "Move to another resolution" : "Resolution"}</label>
            <select id="debate-resolution" value={chosen ?? ""} onChange={(e) => setChosen(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Choose a verified resolution</option>
              {others.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.reference} {x.title}
                </option>
              ))}
            </select>
          </div>
          <Button variant={r ? "quiet" : "live"} disabled={!others.some((x) => x.id === chosen)} onClick={() => void proceed({ type: "debate.open", documentId: chosen! }).then((ok) => ok && setChosen(null))}>
            Put it on the floor
          </Button>
        </div>
      ) : (
        !r && <p className="muted m-0 text-sm">No verified resolution of this agenda is waiting. Approve a draft in the Document Registry.</p>
      )}
    </section>
  );
}
