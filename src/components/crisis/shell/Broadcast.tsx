"use client";

/**
 * Broadcast Control. The chair composes in preview and takes it live. Every
 * picture here is drawn by the projector's own component from the projector's
 * own kind of feed, so nothing unpublished can be put on it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { BUILT_IN_PRESETS, MAX_ARTICLES, SCENES, type BroadcastCommand, type Programme, type Scene, type SceneKind } from "@/lib/crisis/broadcast";
import { OVERLAY_IDS, OVERLAYS } from "@/lib/geo/overlays";
import type { Camera } from "@/lib/geo/prefs";
import { THEME_IDS, THEMES } from "@/lib/geo/themes";
import type { BroadcastDesk } from "@/server/crisis/broadcast";
import { Button, Heading, Notice } from "../../ui";
import { Stage } from "../stage/Stage";
import { useDirectorate } from "./context";

type Desk = Extract<BroadcastDesk, { available: true }>;
type Reply = { desk: BroadcastDesk; screens: string[]; error?: string };
/** A command without the revision, which is filled in as it is sent. */
type Sent = BroadcastCommand extends infer C ? (C extends BroadcastCommand ? Omit<C, "expectedRevision"> : never) : never;

const POLL_MS = 3000;

/** Words are saved when the chair leaves the box, not at every key. */
function Words({ id, label, value, max, onSave, rows }: { id: string; label: string; value: string; max: number; onSave: (v: string) => void; rows?: number }) {
  const props = { id, defaultValue: value, maxLength: max, onBlur: (e: { target: { value: string } }) => e.target.value !== value && onSave(e.target.value) };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rows ? <textarea key={value} rows={rows} {...props} /> : <input key={value} autoComplete="off" {...props} />}
    </div>
  );
}

const linesText = (lines: Programme["marquee"]["lines"]) => lines.map((l) => (l.breaking ? `! ${l.text}` : l.text)).join("\n");
const linesFrom = (text: string): Programme["marquee"]["lines"] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .flatMap((l) => {
      const breaking = l.startsWith("!");
      const words = (breaking ? l.slice(1) : l).trim().slice(0, 160);
      return words ? [{ text: words, breaking }] : [];
    })
    .slice(0, 12);

export function Broadcast() {
  const { status } = useDirectorate();
  const [desk, setDesk] = useState<BroadcastDesk | null>(null);
  const [screens, setScreens] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [monitor, setMonitor] = useState(true);
  const revision = useRef(0);
  const queue = useRef(Promise.resolve());
  /** The preview as last asked for, so that two quick edits do not undo each other. */
  const draft = useRef<Programme | null>(null);
  const waiting = useRef(0);

  const apply = useCallback((reply: Reply) => {
    setDesk(reply.desk);
    setScreens(reply.screens);
    if (reply.desk.available) {
      revision.current = reply.desk.revision;
      if (!waiting.current) draft.current = reply.desk.preview;
    }
  }, []);
  const load = useCallback(async () => {
    const response = await fetch("/api/eb/crisis/broadcast", { cache: "no-store" }).catch(() => null);
    setLost(!response?.ok);
    if (response?.ok && !waiting.current) apply((await response.json()) as Reply);
  }, [apply]);
  useEffect(() => {
    const first = window.setTimeout(load, 0);
    const every = window.setInterval(load, POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [load, status.projector.blank]);

  /** One at a time, so that a chair's own actions never refuse each other as stale. */
  const send = useCallback(
    (command: Sent, path = "/api/eb/crisis/broadcast") => {
      waiting.current++;
      queue.current = queue.current.then(async () => {
        const stamped = command.type === "freeze" || command.type === "unfreeze" || command.type === "replay" || command.type === "sequence.stop" ? command : { ...command, expectedRevision: revision.current };
        const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(stamped) }).catch(() => null);
        const reply = (await response?.json().catch(() => null)) as Reply | null;
        waiting.current--;
        setError(response?.ok ? null : (reply?.error ?? "The server did not answer. Nothing may have changed."));
        if (reply?.desk) apply(reply);
        else void load();
      });
    },
    [apply, load],
  );

  const change = useCallback(
    (patch: Partial<Omit<Programme, "scene">>, scene?: Partial<Scene>) => {
      const current = draft.current;
      if (!current) return;
      const programme = { ...current, ...patch, scene: { ...current.scene, ...scene } };
      draft.current = programme;
      send({ type: "preview.save", programme });
    },
    [send],
  );
  const shot = useCallback((camera: Camera) => change({}, { camera }), [change]);

  const blank = async (on: boolean, at: number) => {
    const response = await fetch("/api/eb/display", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(on ? { type: "blank" } : { type: "restore", expectedRevision: at }) }).catch(() => null);
    setError(response?.ok ? null : "The wall did not answer. Try again, or use the blank control at the top.");
    await load();
  };

  const heading = <Heading title="Broadcast Control" standfirst="Compose in preview, then take it live. Only published matter can be chosen. Words you write here are public once taken." />;
  if (!desk)
    return (
      <>
        {heading}
        {lost ? <Notice>Not connected to the server.</Notice> : <p className="muted">Reading the screens…</p>}
      </>
    );

  const wall = (
    <div className="sr-toolbar-meta">
      <a href="/display/situation" target="_blank" rel="noreferrer" className="btn quiet">
        Open projector
      </a>
      <span className="muted text-sm">{screens.length ? `Screens: ${screens.join(", ")}` : "No paired screen connected"}</span>
    </div>
  );

  if (!desk.available)
    return (
      <>
        {heading}
        {wall}
        <p>There is no live crisis, so the Situation Room is sent nothing. A rehearsal never reaches it.</p>
      </>
    );

  return (
    <>
      {heading}
      {lost && <Notice>Not connected: these monitors may be out of date.</Notice>}
      {error && <Notice action={<Button onClick={() => setError(null)}>Dismiss</Button>}>{error}</Notice>}

      <div className="sr-monitors">
        <section aria-label="Preview">
          <h2 className="editorial-heading">Preview: {SCENES[desk.preview.scene.kind]}</h2>
          <div className="sr-frame">
            <Stage feed={desk.previewFeed} onCamera={shot} />
          </div>
          <p className="muted m-0">Drag or scroll the preview map to frame the shot.</p>
        </section>
        <section aria-label="Live" data-live="">
          <h2 className="editorial-heading">
            Live: {desk.blank ? "blanked" : desk.frozen ? "frozen" : SCENES[desk.liveFeed.scene.kind]}
            {desk.sequence.at !== null && `, sequence step ${desk.sequence.at + 1}`}
          </h2>
          <div className="sr-frame">
            <Stage feed={desk.liveFeed} map={monitor} />
          </div>
          <label className="check">
            <input type="checkbox" checked={monitor} onChange={(e) => setMonitor(e.target.checked)} /> Draw the map on the live monitor
          </label>
        </section>
      </div>

      <div className="sr-toolbar">
        <div className="sr-toolbar-actions">
          <Button variant="live" onClick={() => send({ type: "take" })}>
            Take live
          </Button>
          <Button onClick={() => send({ type: desk.frozen ? "unfreeze" : "freeze" })}>{desk.frozen ? "Unfreeze the wall" : "Freeze the wall"}</Button>
          <Button variant={desk.blank ? "live" : "quiet"} onClick={() => void blank(!desk.blank, desk.displayRevision)}>
            {desk.blank ? "Restore the wall" : "Blank the wall"}
          </Button>
        </div>
        {wall}
      </div>

      <Controls desk={desk} change={change} send={send} />
    </>
  );
}

function Controls({ desk, change, send }: { desk: Desk; change: (patch: Partial<Omit<Programme, "scene">>, scene?: Partial<Scene>) => void; send: (command: Sent) => void }) {
  const programme = desk.preview;
  const { scene, marquee } = programme;
  const [preset, setPreset] = useState("");
  const [event, setEvent] = useState("");
  const [stepSeconds, setStepSeconds] = useState(30);
  const [loop, setLoop] = useState(true);
  const articles = desk.choices.filter((c) => c.article);
  const chosen = scene.articleIds;
  const running = desk.sequence.startedAt !== null;
  const names = new Map(desk.delegations.map((d) => [d.id, d.name]));
  const speakers = desk.speakers;
  const timer = speakers.timer;

  return (
    <div className="sr-controls">
      <fieldset>
        <legend>Scene</legend>
        <div className="field">
          <label htmlFor="sr-kind">Composition</label>
          <select id="sr-kind" value={scene.kind} onChange={(e) => change({}, { kind: e.target.value as SceneKind })}>
            {Object.entries(SCENES).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <Words id="sr-heading" label="Heading (optional)" value={scene.heading} max={120} onSave={(heading) => change({}, { heading })} />
        {(scene.kind === "briefing" || scene.kind === "intermission") && <Words id="sr-message" label="Words on screen" rows={3} value={scene.message} max={600} onSave={(message) => change({}, { message })} />}
        {scene.kind === "intermission" && (
          <div className="field">
            <label htmlFor="sr-minutes">Return in (minutes)</label>
            <input id="sr-minutes" key={scene.minutes ?? ""} type="number" min={1} max={600} defaultValue={scene.minutes ?? ""} onBlur={(e) => change({}, { minutes: Math.min(600, Math.max(0, Math.trunc(Number(e.target.value)))) || null })} />
          </div>
        )}
        <div className="field">
          <label htmlFor="sr-theme">Map appearance</label>
          <select id="sr-theme" value={scene.theme} onChange={(e) => change({}, { theme: e.target.value as Scene["theme"] })}>
            {THEME_IDS.filter((t) => t !== "satellite").map((t) => (
              <option key={t} value={t}>
                {THEMES[t].label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sr-quality">Drawing quality</label>
          <select id="sr-quality" value={scene.quality} onChange={(e) => change({}, { quality: e.target.value as Scene["quality"] })}>
            <option value="auto">Automatic for each screen</option>
            <option value="low">Low: flat, still</option>
            <option value="standard">Standard</option>
            <option value="cinematic">Cinematic</option>
          </select>
        </div>
        <label className="check">
          <input type="checkbox" checked={scene.globe} onChange={(e) => change({}, { globe: e.target.checked })} /> Globe
        </label>
        <details>
          <summary>Map layers</summary>
          {OVERLAY_IDS.map((id) => (
            <label key={id} className="check">
              <input type="checkbox" checked={!scene.hidden.includes(id)} onChange={(e) => change({}, { hidden: e.target.checked ? scene.hidden.filter((h) => h !== id) : [...scene.hidden, id] })} /> {OVERLAYS[id].label}
            </label>
          ))}
        </details>
      </fieldset>

      <fieldset>
        <legend>Camera</legend>
        <div className="row">
          <Button aria-pressed={scene.camera === null} onClick={() => change({}, { camera: null })}>
            Everything released
          </Button>
          {BUILT_IN_PRESETS.map((p) => (
            <Button key={p.name} variant="quiet" onClick={() => change({}, { camera: p.camera })}>
              {p.name}
            </Button>
          ))}
        </div>
        <ul aria-label="Saved camera positions">
          {desk.presets.map((p) => (
            <li key={p.name}>
              <Button variant="quiet" onClick={() => change({}, { camera: p.camera })}>
                {p.name}
              </Button>
              <Button variant="quiet" aria-label={`Remove ${p.name}`} onClick={() => send({ type: "preset.remove", name: p.name })}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <div className="field">
          <label htmlFor="sr-preset">Name this shot</label>
          <input id="sr-preset" value={preset} maxLength={60} autoComplete="off" onChange={(e) => setPreset(e.target.value)} />
        </div>
        <Button
          disabled={!preset.trim() || !scene.camera}
          onClick={() => {
            send({ type: "preset.save", name: preset, camera: scene.camera! });
            setPreset("");
          }}
        >
          Save camera position
        </Button>
      </fieldset>

      <fieldset>
        <legend>Articles and events</legend>
        <p className="muted m-0">
          Up to {MAX_ARTICLES} articles. With none chosen, the article marked for the spotlight at publication is used.
        </p>
        <ul aria-label="Published articles">
          {articles.map((a) => (
            <li key={a.id}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(a.id)}
                  disabled={!chosen.includes(a.id) && chosen.length >= MAX_ARTICLES}
                  onChange={(e) => change({}, { articleIds: e.target.checked ? [...chosen, a.id] : chosen.filter((x) => x !== a.id) })}
                />{" "}
                {a.title}
              </label>
            </li>
          ))}
        </ul>
        {!articles.length && <p className="muted m-0">Nothing has been published.</p>}
        <label className="check">
          <input type="checkbox" checked={programme.sidebar} onChange={(e) => change({ sidebar: e.target.checked })} /> Show articles beside the map
        </label>
        <div className="field">
          <label htmlFor="sr-pin">Event pin to mark</label>
          <select id="sr-pin" value={scene.pinId ?? ""} onChange={(e) => change({}, { pinId: e.target.value || null })}>
            <option value="">None</option>
            {desk.choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sr-event">Replay an event on the wall</label>
          <select id="sr-event" value={event} onChange={(e) => setEvent(e.target.value)}>
            <option value="">All map effects</option>
            {desk.choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
        <Button onClick={() => send({ type: "replay", pinId: event || null })}>Replay now</Button>
      </fieldset>

      <fieldset>
        <legend>Banner and marquee</legend>
        <Words id="sr-banner" label="Breaking-news banner (empty for none)" value={programme.banner?.text ?? ""} max={160} onSave={(text) => change({ banner: text.trim() ? { text: text.trim() } : null })} />
        <label className="check">
          <input type="checkbox" checked={programme.autoBreaking} onChange={(e) => change({ autoBreaking: e.target.checked })} /> Raise a banner by itself for released articles marked breaking
        </label>
        <Words id="sr-lines" label="Your marquee lines, one each. Start with ! for breaking." rows={4} value={linesText(marquee.lines)} max={2000} onSave={(v) => change({ marquee: { ...marquee, lines: linesFrom(v) } })} />
        <label className="check">
          <input type="checkbox" checked={marquee.articles} onChange={(e) => change({ marquee: { ...marquee, articles: e.target.checked } })} /> Also run the lines from published articles
        </label>
      </fieldset>

      <fieldset>
        <legend>Presidential Speakers List</legend>
        <p className="muted m-0 text-sm">These act at once. The wall shows the list while that scene is live.</p>
        <Words id="sr-list" label="Title" value={speakers.title} max={60} onSave={(title) => title.trim() && send({ type: "speakers.set", title, seconds: speakers.seconds })} />
        <div className="sr-field-pair">
          <div className="field">
            <label htmlFor="sr-time">Seconds each</label>
            <input
              id="sr-time"
              key={speakers.seconds}
              type="number"
              min={10}
              max={3600}
              defaultValue={speakers.seconds}
              onBlur={(e) => {
                const seconds = Math.min(3600, Math.max(10, Math.trunc(Number(e.target.value)) || 90));
                if (seconds !== speakers.seconds) send({ type: "speakers.set", title: speakers.title, seconds });
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="sr-add">Add a delegation</label>
            <select id="sr-add" value="" onChange={(e) => e.target.value && send({ type: "speakers.add", delegationId: Number(e.target.value) })}>
              <option value="">Choose</option>
              {desk.delegations
                .filter((d) => !speakers.entries.some((x) => x.delegationId === d.id))
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <p className="m-0">
          <b>Has the floor:</b> {speakers.current ? names.get(speakers.current.delegationId) : "nobody"}
        </p>
        <ol aria-label="Speakers to follow">
          {speakers.entries.map((s, i) => (
            <li key={s.key}>
              <span>
                {i + 1}. {names.get(s.delegationId)}
              </span>
              <span>
                <Button variant="quiet" disabled={i === 0} aria-label={`Move ${names.get(s.delegationId)} up`} onClick={() => send({ type: "speakers.move", key: s.key, by: -1 })}>
                  Up
                </Button>
                <Button variant="quiet" disabled={i === speakers.entries.length - 1} aria-label={`Move ${names.get(s.delegationId)} down`} onClick={() => send({ type: "speakers.move", key: s.key, by: 1 })}>
                  Down
                </Button>
                <Button variant="quiet" aria-label={`Remove ${names.get(s.delegationId)}`} onClick={() => send({ type: "speakers.remove", key: s.key })}>
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ol>
        <div className="row">
          <Button onClick={() => send({ type: "speakers.next" })}>Call next</Button>
          <Button disabled={!timer} onClick={() => send({ type: "speakers.timer", action: timer?.startedAt == null ? "start" : "pause" })}>
            {timer?.startedAt == null ? "Start time" : "Pause time"}
          </Button>
          <Button variant="quiet" disabled={!timer} onClick={() => send({ type: "speakers.timer", action: "reset" })}>
            Reset
          </Button>
          <Button variant="quiet" disabled={!timer} onClick={() => send({ type: "speakers.extend", seconds: 30 })}>
            Add 30 seconds
          </Button>
          <Button variant="quiet" onClick={() => send({ type: "speakers.clear" })}>
            Clear list
          </Button>
        </div>
      </fieldset>

      <fieldset>
        <legend>Automatic sequence</legend>
        <p className="muted m-0">Scenes change by themselves only while you have a sequence running. The banner and marquee stay as taken.</p>
        <ol aria-label="Sequence steps">
          {desk.sequence.steps.map((s, i) => (
            <li key={i} aria-current={desk.sequence.at === i ? "step" : undefined}>
              <span>
                {i + 1}. {SCENES[s.scene.kind]}
                {s.scene.heading && `: ${s.scene.heading}`}, {s.seconds} s{desk.sequence.at === i && " (on air)"}
              </span>
              <Button variant="quiet" disabled={running} aria-label={`Remove step ${i + 1}`} onClick={() => send({ type: "sequence.remove", index: i })}>
                Remove
              </Button>
            </li>
          ))}
        </ol>
        <div className="field">
          <label htmlFor="sr-step">Seconds on screen</label>
          <input id="sr-step" type="number" min={10} max={3600} value={stepSeconds} onChange={(e) => setStepSeconds(Number(e.target.value))} />
        </div>
        <Button disabled={running || !Number.isInteger(stepSeconds) || stepSeconds < 10 || stepSeconds > 3600} onClick={() => send({ type: "sequence.add", seconds: stepSeconds })}>
          Add preview as a step
        </Button>
        <label className="check">
          <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> Repeat until stopped
        </label>
        {running ? (
          <Button variant="live" onClick={() => send({ type: "sequence.stop" })}>
            Stop sequence
          </Button>
        ) : (
          <Button disabled={!desk.sequence.steps.length} onClick={() => send({ type: "sequence.start", loop })}>
            Start sequence
          </Button>
        )}
      </fieldset>
    </div>
  );
}
