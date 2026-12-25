"use client";

/**
 * The production desk: a private preview beside the live programme, and the scene
 * library under them. Nothing chosen here is sent to the server until it is taken.
 */
import { useState } from "react";
import { SAMPLE_PDF_PAGES } from "@/lib/display/fixtures";
import Link from "next/link";
import { autoScene, decidedMotions, hasRecord, project } from "@/lib/display/project";
import { INTERNET_POLICIES, PDF_FITS, SCENE_IDS, SceneParams, sceneInfo, type InternetPolicy, type PdfFit, type SceneId, type SceneRequest } from "@/lib/display/scenes";
import { MOTION_LABELS } from "@/lib/procedure/types";
import { SceneView } from "../display/SceneView";
import { Gavel } from "../Gavel";
import { useProceedings } from "../proceedings/Provider";
import { useShortcuts } from "../proceedings/useShortcuts";
import { Button, Heading } from "../ui";
import { useDisplay } from "./DisplayProvider";
import { BlankControl, ModeLine, ProgrammeView } from "./Monitor";

const blankForm = { headline: "", text: "", minutes: "", motionId: "", page: 1, fit: "page" as PdfFit, documentId: "", clock: false, sample: false };

export function Production() {
  const { snapshot, serverNow } = useProceedings();
  const { status, programme, problem, run } = useDisplay();
  const [picked, setPicked] = useState<{ scene: SceneId; at: number } | null>(null);
  const [form, setForm] = useState(blankForm);
  const set = (patch: Partial<typeof blankForm>) => setForm((f) => ({ ...f, ...patch }));

  useShortcuts({ b: () => void run({ type: "blank" }) });

  if (!status) return <Heading title="Production" standfirst="Reading the display." />;

  const settings = { internetPolicy: status.state.internetPolicy, portalUrl: status.portalUrl };
  const facts = snapshot;
  const automatic = autoScene(facts);
  const scene = picked?.scene ?? automatic;
  const at = picked?.at ?? snapshot.now;
  const decided = decidedMotions(snapshot.proceedings);
  // Motions and amendments both have results to publish; the newest is offered first.
  const results = [
    ...decided.map((m) => ({ value: m.id, at: m.at, label: `${MOTION_LABELS[m.type]}${m.topic ? `: ${m.topic}` : ""} (${m.status})` })),
    ...snapshot.legislation.decided.map((a) => ({ value: `a:${a.amendmentId}`, at: a.at, label: `${a.label} (${a.outcome})` })),
    // Confirmed votes are numbered in order, which stands in for their time here.
    ...snapshot.votes.decided.map((v) => ({ value: `v:${v.voteId}`, at: Number.MAX_SAFE_INTEGER - 1_000_000 + v.voteId, label: `${v.question} (${v.outcome})` })),
  ].sort((a, b) => b.at - a.at);
  const result = form.motionId || results[0]?.value;
  // The window and the scrapped outcome belong to a resolution.
  const subjects = scene === "amendment_window" ? snapshot.legislation.windows : scene === "scrapped" ? snapshot.legislation.scrapped : [];
  const minutes = Number(form.minutes) >= 1 ? Math.min(240, Math.floor(Number(form.minutes))) : undefined;

  const request = (sample: boolean): SceneRequest => ({
    scene,
    params: SceneParams.parse({
      sample,
      page: form.page,
      fit: form.fit,
      ...((scene === "original_pdf" || scene === "resolution_intro") && { documentId: Number(form.documentId) || snapshot.proceedings.debate?.documentId || snapshot.documents[0]?.id }),
      clock: form.clock,
      ...(scene === "announcement" && { headline: form.headline, text: form.text }),
      ...(scene === "intermission" && minutes && { minutes, returnAt: at + minutes * 60_000 }),
      ...(scene === "result" && (result?.startsWith("a:") ? { amendmentId: Number(result.slice(2)) } : result?.startsWith("v:") ? { voteId: Number(result.slice(2)) } : { motionId: result })),
      ...((scene === "amendment_window" || scene === "scrapped") && { documentId: Number(form.documentId) || subjects[0]?.documentId }),
    }),
  });

  const info = sceneInfo(scene);
  const chosenDocument = snapshot.documents.find((d) => d.id === (Number(form.documentId) || snapshot.proceedings.debate?.documentId || snapshot.documents[0]?.id));
  const maxPage = chosenDocument?.pageCount ?? SAMPLE_PDF_PAGES;
  const recorded = !info.sample && hasRecord(facts, settings, request(false), at);
  const sample = form.sample || !recorded;
  const preview = project(facts, settings, request(sample), at);

  const choose = (next: SceneId) => {
    setForm((f) => ({ ...blankForm, headline: f.headline, text: f.text }));
    setPicked({ scene: next, at: serverNow() });
  };
  const take = () => void run({ type: "take", request: request(sample) }).then((ok) => ok && setForm((f) => ({ ...f, sample: false })));
  const needsWords = scene === "announcement" && !form.text.trim() && !form.sample;
  const lift = status.state.blank ? " and lift the blank" : "";
  const manual = status.state.manual;
  const version = programme && `${programme.committeeRevision}.${programme.displayRevision}`;

  return (
    <div className="production">
      <Heading title="Production" standfirst="The preview is yours alone. The wall changes only when you take a scene, or when the committee moves while the display is automatic." />
      {problem && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}

      <div className="monitors">
        <section className="panel" aria-label="Preview">
          <h2 className="editorial-heading">Preview: {info.label}</h2>
          <div data-testid="preview">
            <SceneView scene={preview} label="Private scene preview" offset={0} />
          </div>
          <p className="muted m-0 text-sm">
            {sample ? "Sample content. " : "From the committee record. "}
            {info.trigger}.
          </p>
          <div className="row">
            {scene === "announcement" && (
              <>
                <div className="field">
                  <label htmlFor="headline">Heading</label>
                  <input id="headline" maxLength={60} value={form.headline} placeholder="Announcement" onChange={(e) => set({ headline: e.target.value })} />
                </div>
                <div className="field grow">
                  <label htmlFor="notice">Announcement</label>
                  <input id="notice" maxLength={280} value={form.text} onChange={(e) => set({ text: e.target.value })} />
                </div>
              </>
            )}
            {scene === "intermission" && (
              <div className="field count">
                <label htmlFor="minutes">Minutes</label>
                <input id="minutes" type="number" min={1} max={240} value={form.minutes} onChange={(e) => set({ minutes: e.target.value })} />
              </div>
            )}
            {scene === "result" && results.length > 0 && (
              <div className="field grow">
                <label htmlFor="motion">Result of</label>
                <select id="motion" value={result} onChange={(e) => set({ motionId: e.target.value })}>
                  {results.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {subjects.length > 1 && (
              <div className="field grow">
                <label htmlFor="subject">Resolution</label>
                <select id="subject" value={form.documentId || subjects[0]!.documentId} onChange={(e) => set({ documentId: e.target.value })}>
                  {subjects.map((r) => (
                    <option key={r.documentId} value={r.documentId}>
                      {r.reference}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {(scene === "original_pdf" || scene === "resolution_intro") && snapshot.documents.length > 0 && (
              <div className="field grow">
                <label htmlFor="document">Verified draft</label>
                <select id="document" value={form.documentId || snapshot.documents[0]!.id} onChange={(e) => set({ documentId: e.target.value, page: 1 })}>
                  {snapshot.documents.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.reference}: {d.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {scene === "original_pdf" && (
              <>
                <div className="field count">
                  <label htmlFor="page">Page</label>
                  <input id="page" type="number" min={1} max={maxPage} value={form.page} onChange={(e) => set({ page: Math.min(maxPage, Math.max(1, Math.floor(Number(e.target.value)) || 1)) })} />
                </div>
                <div className="field">
                  <label htmlFor="fit">View</label>
                  <select id="fit" value={form.fit} onChange={(e) => set({ fit: e.target.value as PdfFit })}>
                    {Object.entries(PDF_FITS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="check">
                  <input type="checkbox" checked={form.clock} onChange={(e) => set({ clock: e.target.checked })} />
                  Show the speaker&rsquo;s clock
                </label>
              </>
            )}
            {recorded && (
              <label className="check">
                <input type="checkbox" checked={form.sample} onChange={(e) => set({ sample: e.target.checked })} />
                Use sample content
              </label>
            )}
          </div>
          <div className="row">
            {needsWords ? (
              <Button variant="live" disabled>
                Take live
              </Button>
            ) : sample ? (
              <Gavel key={scene} label={`Take the sample live${lift}`} again="Press again to show sample content" onConfirm={take} />
            ) : scene === "result" ? (
              <Gavel key={scene} label={`Publish the result${lift}`} again="Press again to publish" onConfirm={take} />
            ) : (
              <Button variant="live" onClick={take}>
                Take live{lift}
              </Button>
            )}
            {needsWords && <span className="muted">Write the announcement first.</span>}
          </div>
        </section>

        <section className="panel" aria-label="Programme">
          <h2 className="editorial-heading">On the wall now</h2>
          <ProgrammeView />
          <ModeLine />
          <div className="row">
            <BlankControl />
            {manual ? (
              <Button variant="quiet" onClick={() => void run({ type: "auto" })}>
                Return to automatic
              </Button>
            ) : (
              <Button variant="quiet" onClick={() => void run({ type: "hold" })}>
                Override: hold this scene
              </Button>
            )}
            <span className="muted text-sm">B blanks the display.</span>
          </div>
          {manual && <p className="muted m-0 text-sm">Automatic would show: {sceneInfo(automatic).label}.</p>}
          {manual?.scene === "original_pdf" && manual.params.documentId && (
            <p className="m-0">
              <Link href={`/documents/${manual.params.documentId}`}>Turn pages, zoom and highlight from the document</Link>
            </p>
          )}

          <h2 className="editorial-heading">Displays</h2>
          {status.displays.length ? (
            <ul className="records" data-testid="displays">
              {status.displays.map((d) => (
                <li className="row" key={`${d.id}-${d.connectedAt}`}>
                  <span>
                    <b>{d.name}</b>
                    <span className="muted"> connected {new Date(d.connectedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
                  </span>
                  <span>{d.showing === version ? "Up to date" : "Catching up"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0" data-testid="displays">
              No display is connected. Open /display on the screen and pair it.
            </p>
          )}
          <div className="field">
            <label htmlFor="internet">Internet policy shown during lobbying</label>
            <select id="internet" value={status.state.internetPolicy} onChange={(e) => void run({ type: "internet", policy: e.target.value as InternetPolicy })}>
              {Object.entries(INTERNET_POLICIES).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <span className="help">A notice only. It does not change anyone&rsquo;s access.</span>
          </div>
        </section>
      </div>

      <section aria-label="Scene library" className="panel">
        <h2 className="editorial-heading">Scene library</h2>
        <ul className="library">
          {SCENE_IDS.map((id) => (
            <li key={id}>
              <button type="button" aria-pressed={id === scene} onClick={() => choose(id)} data-ground={sceneInfo(id).ground}>
                <b>{sceneInfo(id).label}</b>
                <span>
                  {[
                    programme?.scene.content.kind === id && "On the wall",
                    automatic === id && "Automatic",
                    sceneInfo(id).sample && "Sample only",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
