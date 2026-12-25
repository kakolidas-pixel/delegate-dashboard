"use client";

/** What is waiting on the Board, beside the map. */
import Link from "next/link";
import { STAGES } from "@/lib/crisis/directorate";
import { TRIGGERS } from "@/lib/crisis/publication";
import { hrefOf, WORKSPACES } from "@/lib/crisis/sections";
import { Heading } from "../../ui";
import { useDirectorate } from "./context";

const clock = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit" });
const simulated = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function Overview() {
  const { status } = useDirectorate();
  const { instance, stage, attention, presence, recent, me, prefs } = status;
  const back = WORKSPACES.find((w) => w.slug && w.slug === prefs.lastWorkspace);
  const waiting = attention
    ? ([
        [attention.uncollated, "submissions not yet in a case file", "submissions"],
        [attention.undecided, "case files without an outcome", "adjudication"],
        [attention.drafts, "open drafts of the world", "world"],
        [attention.packages, "publication packages being prepared", "publications"],
        [attention.review, "scheduled events held for review", "events"],
      ] as const)
    : [];
  return (
    <>
      <Heading title="Overview" standfirst={instance ? instance.title : "No crisis has been activated."} />
      {!instance && (
        <p>
          <Link href="/crisis/administration">Open a rehearsal or activate a crisis in Administration.</Link>
        </p>
      )}
      {stage && (
        <p>
          Stage: <b>{STAGES[stage.stage]}</b>
          {stage.at > 0 && `, marked by ${stage.setBy} at ${clock.format(stage.at)}`}
        </p>
      )}
      {attention && (
        <section aria-label="Waiting on the Board">
          <h2 className="editorial-heading">Waiting on the Board</h2>
          <ul className="records">
            {waiting.map(([n, words, slug]) => (
              <li key={words}>
                <Link href={hrefOf(slug)}>
                  <b>{n}</b> {words}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {attention && attention.scheduled.length > 0 && (
        <section aria-label="Scheduled">
          <h2 className="editorial-heading">Scheduled</h2>
          <ul className="records">
            {attention.scheduled.map((s) => (
              <li key={s.id}>
                <Link href="/crisis/events">{s.title}</Link>{" "}
                <span className="muted">
                  {TRIGGERS[s.trigger]}
                  {s.at !== null && `, ${s.trigger === "simulation_time" ? `${simulated.format(s.at)} UTC` : clock.format(s.at)}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="The chairs">
        <h2 className="editorial-heading">The chairs</h2>
        <ul className="records">
          {presence.map((p) => (
            <li key={p.memberId}>
              <b>{p.memberId === me.id ? "You" : p.name}</b>: {p.workspace}
            </li>
          ))}
        </ul>
        {presence.length < 2 && <p className="muted m-0">No other chair has the Directorate open.</p>}
        {back && (
          <p>
            <Link href={hrefOf(back.slug)}>Return to {back.label}</Link>
          </p>
        )}
      </section>
      {recent.length > 0 && (
        <section aria-label="Latest actions">
          <h2 className="editorial-heading">Latest actions</h2>
          <ul className="records">
            {recent.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                {clock.format(e.at)} <b>{e.actor}</b> {e.action.slice(7).replaceAll("_", " ")}
                {e.subject && <span className="muted"> · {e.subject}</span>}
              </li>
            ))}
          </ul>
          <Link href="/crisis/archive">Historical Archive</Link>
        </section>
      )}
    </>
  );
}
