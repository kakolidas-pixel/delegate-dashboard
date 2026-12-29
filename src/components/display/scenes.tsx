"use client";

/** One composition per scene. Each is drawn from the public content alone. */
import { Fragment, useCallback, useState, type ReactNode, useContext, useEffect } from "react";
import type { AmendmentView, SceneContent } from "@/lib/display/scenes";
import { wordDiff } from "@/lib/legislation/analysis";
import { formatClock } from "@/lib/time";
import { Card, Cards, Digits, Fit, Heading, QrCode, TimeGround, u, useSeconds, Wall } from "./parts";
import { PdfPage } from "./PdfPage";

type Of<K extends SceneContent["kind"]> = Extract<SceneContent, { kind: K }>;

const atTime = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const minutes = (seconds: number) => `${formatClock(seconds)} minutes`;

type Speech = Of<"opening_speeches" | "moderated" | "main_submitter" | "co_submitters">;

/** One card, the clock, and who is next. */
function Speaking({ c, children, aside }: { c: Speech; children?: ReactNode; aside?: ReactNode }) {
  return (
    <TimeGround clock={c.clock}>
      <div className="wl-top">
        <Heading size={48}>{c.heading}</Heading>
        {aside}
      </div>
      <div className="wl-speaking">
        <div className="wl-speaking-main">
          <div className="wl-hero">
            {c.speaker ? <Card who={c.speaker} width={c.next.length ? 800 : 1168} posture="floor" /> : <p className="wl-line">The floor is open.</p>}
          </div>
          {children}
          <div className="wl-under">
            {c.clock && <Digits clock={c.clock} size={children ? 150 : 200} />}
            <div>
              {c.clock?.status === "paused" && <p className="wl-line wl-strong">Paused</p>}
              {c.label && !c.heading.toLowerCase().startsWith(c.label.toLowerCase()) && !c.label.toLowerCase().startsWith(c.heading.toLowerCase()) && <p className="wl-line">{c.label}</p>}
              {c.note && <p className="wl-line wl-note">{c.note}</p>}
            </div>
          </div>
        </div>
        {c.next.length > 0 && (
          <div className="wl-next">
            <p className="wl-line">Next to speak</p>
            <ol>
              {c.next.map((w) => (
                <li key={w.code} data-testid="wall-next">
                  <Card who={w} width={300} />
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </TimeGround>
  );
}

function ConsultationTotal({ c }: { c: Of<"moderated"> }) {
  const left = useSeconds(c.total);
  return c.total && <p className="wl-line">Consultation: {formatClock(Math.max(0, left))} remaining</p>;
}

function RollCall({ c }: { c: Of<"roll_call"> }) {
  return (
    <div className="wl-fill">
      <div className="wl-top">
        <Heading>Roll call</Heading>
        <p className="wl-line">
          <b>
            {c.present} of {c.registered}
          </b>{" "}
          voting delegations present.
        </p>
      </div>
      <Cards items={c.members} width={1168} height={500} />
    </div>
  );
}

/** The motion in hand. */
function Proposed({ c }: { c: Of<"motion"> }) {
  return (
    <div className="wl-hand">
      <p className="wl-line">Motion before the committee</p>
      <Heading size={c.waiting.length ? 48 : 60}>{c.title}</Heading>
      <hr className="wl-brass" />
      <Fit max={c.waiting.length ? 40 : 52} className="wl-grow">
        {c.topic || "No further wording."}
      </Fit>
      <div className="wl-under">
        <Card who={c.proposer} width={c.waiting.length ? 220 : 270} posture="present" />
        <div className="wl-grow">
          <p className="wl-line">
            Proposed by <b>{c.proposer.name}</b>
          </p>
          {(c.totalSeconds !== null || c.speakerSeconds !== null) && (
            <p className="wl-line">
              {c.totalSeconds !== null && <>Proposed duration {minutes(c.totalSeconds)}. </>}
              {c.speakerSeconds !== null && <>{c.speakerSeconds} seconds each.</>}
            </p>
          )}
          <p className="wl-line wl-strong">{c.requirement}</p>
        </div>
      </div>
    </div>
  );
}

function Motion({ c }: { c: Of<"motion"> }) {
  const shown = c.waiting.slice(0, 4);
  return (
    <div className="wl-fill wl-motions">
      <Proposed key={c.id} c={c} />
      {c.waiting.length > 0 && (
        <div className="wl-queue">
          <p className="wl-line">Then, in this order</p>
          <ol>
            {shown.map((w, i) => (
              <li key={w.id} data-testid="wall-slip">
                <b>{i + 2}</b>
                <span>
                  <span className="wl-strong">{w.title}</span>
                  <span>
                    {w.by}
                    {w.times && ` · ${w.times}`}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          {c.waiting.length > shown.length && <p className="wl-line">and {c.waiting.length - shown.length} more</p>}
        </div>
      )}
    </div>
  );
}

function Unmoderated({ c }: { c: Of<"unmoderated"> }) {
  return (
    <TimeGround clock={c.total}>
      <Heading>Unmoderated caucus</Heading>
      <Fit max={44} className="wl-topic">
        {c.topic}
      </Fit>
      <Digits clock={c.total} size={300} />
      <p className="wl-line">Delegates may leave their seats to negotiate and draft. Return to your seats when the time ends.</p>
    </TimeGround>
  );
}

function RoundRobin({ c }: { c: Of<"round_robin"> }) {
  return (
    <TimeGround clock={c.clock}>
      <div className="wl-top">
        <Heading size={48}>Round robin</Heading>
        {c.topic && <p className="wl-line wl-clamp">{c.topic}</p>}
      </div>
      <div className="wl-under wl-robin">
        {c.current ? <Card who={c.current} width={560} posture="floor" /> : <p className="wl-line">Waiting for the next delegation.</p>}
        {c.clock && <Digits clock={c.clock} size={180} />}
      </div>
      <Cards items={c.queue} width={1168} height={250} max={190} />
    </TimeGround>
  );
}

function Lobbying({ c }: { c: Of<"lobbying"> }) {
  return (
    <TimeGround clock={c.total}>
      <div className="wl-top">
        <Heading>Lobbying</Heading>
        {c.internet && <p className="wl-line">{c.internet}</p>}
      </div>
      <Digits clock={c.total} size={340} />
      <p className="wl-line wl-foot">{c.submissions}</p>
    </TimeGround>
  );
}

function ResolutionIntro({ c }: { c: Of<"resolution_intro"> }) {
  return (
    <div className="wl-fill wl-column">
      <p className="wl-line">Draft resolution {c.documentId}</p>
      <Fit max={88} className="wl-grow wl-display">
        {c.title}
      </Fit>
      <hr className="wl-brass" />
      <div className="wl-under">
        <div>
          <p className="wl-line">Main submitter</p>
          <Card who={c.main} width={420} />
        </div>
        <div className="wl-grow">
          <p className="wl-line">Co-submitters</p>
          <Cards items={c.co} width={700} height={140} max={260} />
        </div>
      </div>
    </div>
  );
}

/** True until the server time given, measured on the server's clock. */
function useUntil(until: number | null) {
  const { offset } = useContext(Wall);
  const [passed, setPassed] = useState<number | null>(null);
  useEffect(() => {
    if (until === null) return;
    const id = window.setTimeout(() => setPassed(until), Math.max(0, until - (Date.now() + offset)));
    return () => window.clearTimeout(id);
  }, [until, offset]);
  return until !== null && passed !== until;
}

function OriginalDocument({ c }: { c: Of<"original_pdf"> }) {
  const [pages, setPages] = useState<number | null>(null);
  const onPages = useCallback((n: number) => setPages(n), []);
  const marked = useUntil(c.marksUntil);
  return (
    <div className="wl-document">
      <PdfPage src={c.src} page={c.page} fit={c.fit} zoom={c.zoom} x={c.x} y={c.y} marks={marked ? c.marks : []} onPages={onPages} />
      <div className="wl-strip">
        <div className="wl-grow">
          <Heading size={32}>{c.title}</Heading>
          <p className="wl-line">
            {c.documentId}. The original document. Page {pages ? Math.min(c.page, pages) : c.page}
            {pages ? ` of ${pages}` : ""}
          </p>
        </div>
        {c.speaker && <Card who={c.speaker} width={240} posture="present" />}
        {c.clock && <Digits clock={c.clock} size={72} />}
      </div>
    </div>
  );
}

function ForAgainst({ c }: { c: Of<"for_against"> }) {
  const side = (name: "for" | "against") => (
    <div className={`wl-side wl-${name}`}>
      <p className="wl-side-title">{name === "for" ? "For" : "Against"}</p>
      {c.side === name && c.speaker && (
        <div className="wl-hero">
          <Card who={c.speaker} width={340} posture="floor" />
        </div>
      )}
      <ol>
        {c[name].slice(0, c.side === name ? 3 : 5).map((w) => (
          <li key={w.code}>
            <Card who={w} width={240} />
          </li>
        ))}
      </ol>
    </div>
  );
  return (
    <TimeGround clock={c.clock} className="wl-bleed">
      <div className="wl-division">
        {side("against")}
        <div className="wl-middle">
          <Heading size={36}>Speeches for and against</Heading>
          {c.clock && <Digits clock={c.clock} size={150} />}
          {!c.speaker && <p className="wl-line">Nobody has the floor.</p>}
        </div>
        {side("for")}
      </div>
    </TimeGround>
  );
}

function Questions({ c }: { c: Of<"questions"> }) {
  return (
    <TimeGround clock={c.clock}>
      <Heading size={48}>{c.label}</Heading>
      <div className="wl-facing">
        {c.questioner && (
          <div>
            <p className="wl-line">Asking</p>
            <Card who={c.questioner} width={400} posture="present" />
          </div>
        )}
        {c.respondent && (
          <div>
            <p className="wl-line">Answering</p>
            <Card who={c.respondent} width={c.questioner ? 660 : 900} posture="floor" />
          </div>
        )}
      </div>
      {c.clock && <Digits clock={c.clock} size={200} />}
    </TimeGround>
  );
}

function AmendmentWindow({ c }: { c: Of<"amendment_window"> }) {
  // Counting down to a time of day: the whole window is the share of the last thirty minutes.
  const clock = { durationMs: 30 * 60_000, extensionMs: 0, spentMs: 0, startedAt: c.deadline - 30 * 60_000, status: "running" as const };
  return (
    <TimeGround clock={clock}>
      <div className="wl-top">
        <Heading>Amendment submissions</Heading>
        <p className="wl-line">{c.internet}</p>
      </div>
      <div className="wl-window">
        <div>
          <p className="wl-line">Closes at {atTime(c.deadline)}</p>
          <Digits clock={clock} size={220} />
          <p className="wl-line wl-strong">{c.count} amendments received</p>
        </div>
        <div className="wl-scan">
          {c.url ? <QrCode value={c.url} size={320} /> : <div className="wl-qr-missing">No portal address is configured, so no code is shown.</div>}
          <p className="wl-line">{c.url ?? "Ask the Executive Board for the address."}</p>
        </div>
      </div>
    </TimeGround>
  );
}

/**
 * The proposed wording with its differences marked: struck through where removed,
 * underlined where added. Where most of it is new, marks would break it up past
 * reading from the back of the room, so it is set whole beside the original.
 */
function Changes({ from, to }: { from: string; to: string }) {
  const parts = wordDiff(from, to);
  const kept = parts.reduce((n, s) => n + (s.kind === "same" ? s.text.trim().length : 0), 0);
  if (kept < to.length / 2) return <ins>{to}</ins>;
  return parts.map((s, i) =>
    s.kind === "added" ? (
      <ins key={i}>{s.text}</ins>
    ) : s.kind === "removed" ? (
      // A space, so a word taken out does not run into the one put in its place.
      <Fragment key={i}>
        <del>{s.text}</del>{" "}
      </Fragment>
    ) : (
      <span key={i}>{s.text}</span>
    ),
  );
}

function Comparison({ a }: { a: AmendmentView }) {
  return (
    <div className="wl-comparison">
      <div className="sheet pink">
        <p className="wl-line">{a.originalLabel}</p>
        <Fit max={40} className="wl-grow wl-clause">
          {a.original}
        </Fit>
      </div>
      <div className="sheet yellow">
        <p className="wl-line">
          {a.by.name}: {a.target.charAt(0).toLowerCase() + a.target.slice(1)}
        </p>
        <Fit max={40} className="wl-grow wl-clause">
          {a.action === "Delete" ? <del>{a.original}</del> : a.action === "Replace" ? <Changes from={a.original} to={a.proposed} /> : <ins>{a.proposed}</ins>}
        </Fit>
      </div>
    </div>
  );
}

function Amendment({ c }: { c: Of<"amendment"> }) {
  return (
    <div className="wl-fill wl-column">
      <Heading size={40}>Amendment {c.amendment.number}</Heading>
      <Comparison a={c.amendment} />
    </div>
  );
}

function AmendmentSpeech({ c }: { c: Of<"amendment_speech"> }) {
  return (
    <div className="wl-split">
      <div className="wl-fill wl-column">
        <Heading size={36}>Amendment {c.amendment.number}</Heading>
        <Comparison a={c.amendment} />
      </div>
      <TimeGround clock={c.clock} className="wl-bar">
        <Card who={c.speaker} width={300} posture="present" />
        <p className="wl-line wl-grow">{c.label}</p>
        <Digits clock={c.clock} size={112} />
      </TimeGround>
    </div>
  );
}

function Voting({ c }: { c: Of<"voting"> }) {
  const questionBlock = (
    <div className="wl-question">
      <Heading size={40}>The question</Heading>
      <Fit max={48} className="wl-grow">
        {c.question}
      </Fit>
      <hr className="wl-brass" />
      <p className="wl-line">
        <b>{c.eligible}</b> eligible to vote
      </p>
      <p className="wl-line">
        {c.majority}: <b>{c.needed}</b> needed
      </p>
      <p className="wl-line">{c.abstentions}</p>
      {c.others.length > 0 && <p className="wl-line wl-behind">Waiting: {c.others.join(", ")}</p>}
      {c.showColumns && c.ballots && (
        <div className="wl-abstain-box">
          <p className="wl-abstain-title">Abstentions ({c.ballots.abstain.length})</p>
          {c.ballots.abstain.length > 0 && (
            <ul className="wl-ballot-list wl-ballot-list-center">
              {c.ballots.abstain.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );

  if (!c.showColumns) {
    return <div className="wl-vote wl-vote-simple">{questionBlock}</div>;
  }

  return (
    <div className="wl-vote">
      <div className="wl-against">
        <p className="wl-side-title">Against{c.ballots ? ` (${c.ballots.against.length})` : ""}</p>
        {c.ballots && c.ballots.against.length > 0 && (
          <ul className="wl-ballot-list">
            {c.ballots.against.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        )}
      </div>
      {questionBlock}
      <div className="wl-for">
        <p className="wl-side-title">For{c.ballots ? ` (${c.ballots.for.length})` : ""}</p>
        {c.ballots && c.ballots.for.length > 0 && (
          <ul className="wl-ballot-list">
            {c.ballots.for.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Result({ c }: { c: Of<"result"> }) {
  const counted = c.votesFor !== null && c.votesAgainst !== null && c.eligible > 0;
  const rest = counted ? c.eligible - c.votesFor! - c.votesAgainst! : 0;
  return (
    <div className="wl-fill wl-column">
      <Heading size={96}>{c.outcome}</Heading>
      <hr className="wl-brass" />
      <Fit max={40} className="wl-grow">
        {c.question}
      </Fit>
      {counted && (
        <>
          <div className="wl-counts">
            <p>
              <b>{c.votesAgainst}</b> against
            </p>
            <p>
              <b>{rest}</b> not voting for or against
            </p>
            <p>
              <b>{c.votesFor}</b> for
            </p>
          </div>
          <div className="division wl-proportion" style={{ gridTemplateColumns: `${c.votesAgainst}fr ${rest}fr ${c.votesFor}fr` }}>
            <div className="noes" />
            <div />
            <div className="ayes" />
            <i className="bar" style={{ right: `${(c.needed / c.eligible) * 100}%` }} />
          </div>
          <p className="wl-line">
            {c.needed} of {c.eligible} were needed.
          </p>
        </>
      )}
      {!!c.roll?.length && (
        <ul className="wl-roll" aria-label="How each delegation voted">
          {c.roll.map((b) => (
            <li key={b.code}>
              <b>{b.code}</b> {b.choice}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Scrapped({ c }: { c: Of<"scrapped"> }) {
  return (
    <div className="wl-fill wl-scrapped">
      <div className="sheet white" aria-hidden="true" />
      <div className="wl-column">
        <p className="wl-line">Draft resolution {c.documentId}</p>
        <Heading>Resolution scrapped</Heading>
        <Fit max={40} className="wl-grow">
          {c.title}
        </Fit>
        <hr className="wl-brass" />
        <p className="wl-line">
          <b>
            {c.affected} of {c.operative}
          </b>{" "}
          original operative clauses were substantively changed. The threshold is {c.threshold}.
        </p>
        <p className="wl-line wl-strong">{c.disposition}</p>
      </div>
    </div>
  );
}

function Announcement({ c }: { c: Of<"announcement"> }) {
  return (
    <div className="wl-fill">
      <div className="sheet white wl-notice">
        <Heading size={32}>{c.headline}</Heading>
        <hr className="wl-brass" />
        <Fit max={96} min={40} className="wl-grow wl-display">
          {c.text}
        </Fit>
      </div>
    </div>
  );
}

function Countdown({ until }: { until: number }) {
  // Expressed as a server clock that runs out at the return time.
  const span = 4 * 60 * 60_000;
  const clock = { durationMs: span, extensionMs: 0, spentMs: 0, startedAt: until - span, status: "running" as const };
  const left = useSeconds(clock);
  // No draining ground and no overtime: a break carries no last-seconds pressure.
  return left > 0 ? (
    <div className="digits" role="timer" style={{ fontSize: u(200) }}>
      {formatClock(left)}
    </div>
  ) : null;
}

function Intermission({ c }: { c: Of<"intermission"> }) {
  return (
    <div className="wl-fill wl-column">
      <Heading size={96}>Intermission</Heading>
      <hr className="wl-brass" />
      <p className="wl-line">{c.note}</p>
      {c.returnAt !== null && (
        <>
          <p className="wl-big">Proceedings resume at {atTime(c.returnAt)}</p>
          <Countdown until={c.returnAt} />
        </>
      )}
    </div>
  );
}

function Adjournment({ c, conference }: { c: Of<"adjournment">; conference: string }) {
  return (
    <div className="wl-fill wl-column">
      <p className="wl-line">{conference}</p>
      <Heading size={96}>The committee stands adjourned</Heading>
      <hr className="wl-brass" />
      {c.session !== null && <p className="wl-big">Session {c.session} is closed.</p>}
      <div className="holding-cards wl-laid" aria-hidden="true">
        {Array.from({ length: 14 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
    </div>
  );
}

export function Composition({ content: c, conference }: { content: Exclude<SceneContent, { kind: "blank" | "opening" }>; conference: string }) {
  switch (c.kind) {
    case "roll_call":
      return <RollCall c={c} />;
    case "opening_speeches":
    case "main_submitter":
    case "co_submitters":
      return <Speaking c={c} />;
    case "moderated":
      return (
        <Speaking c={c} aside={<ConsultationTotal c={c} />}>
          <Fit max={40} className="wl-topic">
            {c.topic}
          </Fit>
        </Speaking>
      );
    case "motion":
      return <Motion c={c} />;
    case "unmoderated":
      return <Unmoderated c={c} />;
    case "round_robin":
      return <RoundRobin c={c} />;
    case "lobbying":
      return <Lobbying c={c} />;
    case "resolution_intro":
      return <ResolutionIntro c={c} />;
    case "original_pdf":
      return <OriginalDocument c={c} />;
    case "for_against":
      return <ForAgainst c={c} />;
    case "questions":
      return <Questions c={c} />;
    case "amendment_window":
      return <AmendmentWindow c={c} />;
    case "amendment":
      return <Amendment c={c} />;
    case "amendment_speech":
      return <AmendmentSpeech c={c} />;
    case "voting":
      return <Voting c={c} />;
    case "result":
      return <Result c={c} />;
    case "scrapped":
      return <Scrapped c={c} />;
    case "announcement":
      return <Announcement c={c} />;
    case "intermission":
      return <Intermission c={c} />;
    case "adjournment":
      return <Adjournment c={c} conference={conference} />;
  }
}
