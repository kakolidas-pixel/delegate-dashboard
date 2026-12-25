"use client";

/**
 * One 16:9 picture of the Situation Room. The projector, the preview and the
 * live monitor all draw this, so what a chair sees is what the room gets. Sizes
 * are relative to the picture, not the window.
 */
import { useEffect, useState } from "react";
import type { SituationFeed, Speakers } from "@/lib/crisis/broadcast";
import { CATEGORY_LABELS } from "@/lib/crisis/publication";
import type { PublicationCategory } from "@/lib/crisis/types";
import type { Item } from "@/lib/crisis/views";
import type { Camera, Prefs } from "@/lib/geo/prefs";
import { remainingMs, totalMs } from "@/lib/procedure/timer";
import { OrbitalView } from "../../map/OrbitalView";
import { Clocks, left } from "../shared";
import { StageMap } from "./StageMap";

/** The server's time on this device, often enough for a clock that counts seconds. */
function useNow(serverNow: number) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const offset = serverNow - Date.now();
    const tick = () => setNow(Date.now() + offset);
    tick();
    const every = window.setInterval(tick, 250);
    return () => window.clearInterval(every);
  }, [serverNow]);
  return now;
}

const text = (v: unknown) => (typeof v === "string" ? v : "");
const hour = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit" });

function Article({ item, full = false }: { item: Item; full?: boolean }) {
  const d = item.data ?? {};
  const intro = text(d.standfirst) || (full ? "" : text(d.body).slice(0, 220));
  return (
    <article className="sheet white sr-article">
      <div className="stock">
        <b>{CATEGORY_LABELS[text(d.category) as PublicationCategory] ?? "News"}</b>
      </div>
      <h2>{item.title}</h2>
      {text(d.byline) && <p className="sr-byline">{text(d.byline)}</p>}
      {intro && <p className="sr-intro">{intro}</p>}
      {full && <p className="sr-words">{text(d.body)}</p>}
    </article>
  );
}

function SpeakersScene({ speakers, now }: { speakers: Speakers; now: number }) {
  const clock = speakers.clock;
  const ms = clock ? remainingMs(clock, now) : 0;
  const share = clock ? Math.max(0, Math.min(1, ms / totalMs(clock))) : 0;
  return (
    <section className="sr-cover sr-speakers" aria-label={speakers.title}>
      {clock && <i className="sr-lit" style={{ height: `${share * 100}%` }} aria-hidden="true" />}
      <h2>{speakers.title}</h2>
      <div className="sr-floor">
        <p className="sr-name">{speakers.current ?? "No delegation has the floor"}</p>
        {clock && (
          <p className="sr-numeral" role="timer">
            {ms < 0 ? `Over by ${left(-ms)}` : left(ms)}
          </p>
        )}
      </div>
      <div>
        <h3>{speakers.next.length ? "To follow" : "The list is empty"}</h3>
        <ol>
          {speakers.next.slice(0, 6).map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ol>
        {speakers.next.length > 6 && <p>And {speakers.next.length - 6} more</p>}
      </div>
    </section>
  );
}

export type StageProps = {
  feed: SituationFeed;
  /** The preview only: frame the shot by hand. */
  onCamera?: (camera: Camera) => void;
  /** A screen's own limit, for weaker hardware. */
  quality?: Prefs["quality"];
  /** Off for a monitor that has no need of its own map. */
  map?: boolean;
};

export function Stage({ feed, onCamera, quality, map = true }: StageProps) {
  const now = useNow(feed.now);
  const { scene } = feed;
  const articles = feed.articles.flatMap((id) => feed.items.find((i) => i.id === id) ?? []);
  const orbital = scene.kind === "orbital";
  const inSpace = feed.items.some((i) => i.kind === "space_asset") && !scene.hidden.includes("space");
  const spotlight = scene.kind === "spotlight" ? articles[0] : undefined;
  const beside = scene.kind === "map" ? articles : [];
  const onMap = scene.kind === "map" || scene.kind === "spotlight";
  const level = quality ?? scene.quality;

  if (feed.blank) return <div className="sr-stage sr-blank" role="img" aria-label="Screen blanked" />;

  return (
    <div className="sr-stage" data-scene={scene.kind}>
      <header className="sr-head">
        <h1>{feed.title || "Situation Room"}</h1>
        {feed.status === "suspended" && <p>Suspended</p>}
        {feed.simulation && <Clocks serverNow={feed.now} sim={feed.simulation} />}
      </header>
      <div className="sr-body">
        {feed.status === "concluded" && (
          <section className="sr-cover">
            <h2>The crisis has concluded.</h2>
          </section>
        )}
        {feed.status === "none" && (
          <section className="sr-cover">
            <h2>Situation Room</h2>
          </section>
        )}
        {feed.simulation && feed.status !== "concluded" && (
          <>
            {/* Kept mounted under the other scenes, so returning to it is immediate. */}
            {map && <StageMap items={feed.items} scene={scene} replay={feed.replay} quality={level} cover={{ left: spotlight ? 0.46 : 0, right: beside.length ? 0.32 : 0 }} onCamera={onCamera} />}
            <div className="sr-layer" key={scene.kind}>
              {onMap && scene.heading && <h2 className="sr-caption">{scene.heading}</h2>}
              {beside.length > 0 && (
                <aside className="sr-side" aria-label="Public bulletins">
                  {beside.map((a) => (
                    <Article key={a.id} item={a} />
                  ))}
                </aside>
              )}
              {onMap && inSpace && !beside.length && !spotlight && (
                <div className="sr-inset">
                  <OrbitalView items={feed.items} still={level === "low"} compact />
                </div>
              )}
              {spotlight && (
                <aside className="sr-spotlight" aria-label="Spotlight">
                  <Article item={spotlight} full />
                </aside>
              )}
              {scene.kind === "briefing" && (
                <section className="sr-cover sr-briefing" aria-label="Crisis briefing">
                  <h2>{scene.heading || "Crisis briefing"}</h2>
                  {scene.message && <p className="sr-message">{scene.message}</p>}
                  <div className="sr-sheets">
                    {articles.map((a) => (
                      <Article key={a.id} item={a} />
                    ))}
                  </div>
                </section>
              )}
              {orbital && (
                <section className="sr-cover sr-orbit" aria-label="Orbital view">
                  <h2>{scene.heading || "Orbital view"}</h2>
                  {inSpace ? <OrbitalView items={feed.items} still={level === "low"} /> : <p className="sr-message">No space assets have been made public.</p>}
                </section>
              )}
              {scene.kind === "speakers" && feed.speakers && <SpeakersScene speakers={feed.speakers} now={now} />}
              {scene.kind === "countdown" && (
                <section className="sr-cover" aria-label="Submission countdown">
                  <h2>{scene.heading || "Submissions"}</h2>
                  {feed.open.length === 0 && <p className="sr-message">No submission channel is open.</p>}
                  <dl className="sr-counts">
                    {feed.open.map((c) => (
                      <div key={c.channel}>
                        <dt>{c.label}</dt>
                        <dd role="timer">{c.deadline === null ? "Open" : c.deadline > now ? left(c.deadline - now) : "Closed"}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              {scene.kind === "intermission" && (
                <section className="sr-cover" aria-label="Intermission">
                  <h2>{scene.heading || "Intermission"}</h2>
                  {scene.message && <p className="sr-message">{scene.message}</p>}
                  {scene.returnAt !== null && <p className="sr-numeral">Return at {hour.format(scene.returnAt)}</p>}
                </section>
              )}
            </div>
          </>
        )}
        {feed.banner && (
          <p className="sr-banner" role="alert">
            <b>Breaking</b> {feed.banner.text}
          </p>
        )}
      </div>
      {feed.marquee.length > 0 && <Marquee lines={feed.marquee} />}
    </div>
  );
}

/** Moves at one reading speed however much there is to read. */
function Marquee({ lines }: { lines: SituationFeed["marquee"] }) {
  const length = lines.reduce((n, l) => n + l.text.length + 8, 0);
  return (
    <div className="sr-marquee" aria-label="Headlines">
      {/* Keyed on the words, so a poll does not send it back to the start but an edit does. */}
      <ul key={lines.map((l) => l.text).join("|")} style={{ animationDuration: `${Math.max(24, length * 0.2)}s` }}>
        {lines.map((l, i) => (
          <li key={i}>
            {l.breaking && <b>Breaking: </b>}
            {l.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
