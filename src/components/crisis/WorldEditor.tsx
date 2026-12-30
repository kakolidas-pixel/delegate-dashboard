"use client";

/**
 * The Board's World Editor. Edits gather in a shared draft, which nobody else
 * sees until it is published. "Show the world as" previews the draft through the
 * same server filtering that publication will use.
 */
import { useCallback, useEffect, useState } from "react";
import { LAYERS, type Disclosure } from "@/lib/crisis/types";
import { OVERLAYS } from "@/lib/geo/overlays";
import { shapeOf } from "@/lib/geo/validate";
import type { EditorPage, History } from "@/server/crisis/editor";
import { Gavel } from "../Gavel";
import { MapView, type MapEditor } from "../map/MapView";
import { Button, Field, Notice } from "../ui";
import { blank, changeFrom, effectOf, fingerprint, isDocumentTool, open, ownsNational, shapesFor, TOOL_GROUPS, type Form, type ShapeType } from "./editor/form";
import { UnitPicker, ZoneFormExtras, ZoneNameAndDescription } from "./editor/Panels";
import { Rules, tidy } from "./editor/Rules";
import { Items } from "./shared";

const SHAPES: Record<ShapeType, string> = { Point: "Point", LineString: "Line", Polygon: "Area" };
const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium" });

export function WorldEditor({ initial }: { initial: EditorPage }) {
  const [page, setPage] = useState(initial);
  const [as, setAs] = useState("");
  const [draftId, setDraftId] = useState<string | null>(initial.drafts[0]?.id ?? null);
  const [form, setForm] = useState<Form | null>(null);
  /** "shape", or the number of the disclosure rule whose stand-in is being drawn. */
  const [target, setTarget] = useState<"shape" | number | null>(null);
  const [past, setPast] = useState<{ id: string; title: string; revisions: History } | null>(null);
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);

  const query = new URLSearchParams({ ...(as && { as }), ...(draftId && { draft: draftId }) }).toString();
  const refresh = useCallback(async () => {
    const response = await fetch(`/api/eb/crisis/world?${query}`, { cache: "no-store" }).catch(() => null);
    setLost(!response?.ok);
    if (response?.ok) setPage((await response.json()) as EditorPage);
  }, [query]);
  useEffect(() => {
    const first = window.setTimeout(refresh, 0);
    const every = window.setInterval(refresh, 5000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [refresh]);

  const draft = page.drafts.find((d) => d.id === draftId) ?? null;
  const editing = !as && !page.closed && page.instanceId !== null;

  async function send(command: object): Promise<boolean> {
    setBusy(true);
    const response = await fetch("/api/eb/crisis/world", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instanceId: page.instanceId, ...command }) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (EditorPage & { error?: string }) | null;
    setBusy(false);
    if (!response?.ok || !body) {
      setError(body?.error ?? "The server did not answer. Nothing may have changed.");
      await refresh();
      return false;
    }
    setError(null);
    setPage(body);
    setDraftId(body.draftId);
    return true;
  }
  const inDraft = (type: string, extra: object = {}) => (draft ? send({ type, draftId: draft.id, expectedRevision: draft.revision, ...extra }) : Promise.resolve(false));

  function close() {
    setForm(null);
    setTarget(null);
  }
  function start(next: Form | null) {
    setForm(next);
    setTarget(next && next.shape && !next.entityId ? "shape" : null);
    setError(null);
  }
  function edit(id: string) {
    const object = page.objects.find((o) => o.id === id);
    const next = object && open(object);
    if (next) start(next);
    else setError("That kind of record is not edited on the map.");
  }

  async function save() {
    if (!form) return;
    const now = form.entityId ? page.objects.find((o) => o.id === form.entityId) : undefined;
    if (form.entityId && (!now || fingerprint(now) !== form.seen)) return setError("This object has changed since you opened it. Close the form and open it again.");
    const result = changeFrom({ ...form, rules: tidy(form.rules) });
    if ("problem" in result) return setError(result.problem);
    if (await inDraft("draft.put", { change: result.change })) close();
  }

  async function showHistory(id: string, name: string) {
    const response = await fetch(`/api/eb/crisis/world?history=${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setPast({ id, title: name, revisions: (await response.json()) as History });
  }

  // What a click on the map is adding to: the object's shape, or a rule's stand-in.
  const rule = typeof target === "number" ? form?.rules[target] : undefined;
  const standIn = rule?.shown?.geometry;
  const drawingPoints = !form || target === null ? null : target === "shape" ? form.points : standIn ? (standIn.type === "Point" ? [standIn.coordinates] : standIn.type === "LineString" ? standIn.coordinates : standIn.coordinates[0]!.slice(0, -1)) : [];
  const [corners, setCorners] = useState<[number, number][]>([]);
  const points = target === "shape" || target === null ? drawingPoints : corners;
  const drawingType: ShapeType | null = form && target !== null ? (form.shape ?? "Polygon") : null;

  function onPoints(next: [number, number][]) {
    if (!form || target === null) return;
    if (target === "shape") return setForm({ ...form, points: next });
    setCorners(next);
    const geometry = shapeOf(drawingType!, next) ?? undefined;
    setForm({ ...form, rules: form.rules.map((r, i) => (i === target ? { ...r, shown: { title: r.shown?.title ?? "", ...r.shown, geometry } } : r)) });
  }
  function drawStandIn(index: number | null) {
    setTarget(index);
    setCorners([]);
  }

  const mapEditor: MapEditor | undefined = editing && draft ? { drawing: drawingType && points ? { type: drawingType, points } : null, onPoints, onEdit: edit } : undefined;
  const places = page.objects.filter((o) => o.kind === "geo_feature");
  const nameOf = (o: { data: Record<string, unknown> }) => String(o.data.title ?? o.data.name);
  const set = (patch: Partial<Form>) => setForm((f) => f && { ...f, ...patch });
  const coordinates = (points ?? []).map(([x, y]) => `${y}, ${x}`).join("\n");

  return (
    <div className="chamber-console">
      {error && <Notice>{error}</Notice>}
      {page.problem && <Notice>This draft cannot be published as it stands: {page.problem} The map shows the live world.</Notice>}

      <div className="row">
        <div className="field">
          <label htmlFor="world-as">Show the world as</label>
          <select
            id="world-as"
            value={as}
            onChange={(e) => {
              close();
              setAs(e.target.value);
            }}
          >
            <option value="">The Board (everything)</option>
            <option value="public">Public and projector</option>
            {page.delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        {page.instanceId !== null && (
          <div className="field">
            <label htmlFor="world-draft">Draft</label>
            <select
              id="world-draft"
              value={draftId ?? ""}
              onChange={(e) => {
                close();
                setDraftId(e.target.value || null);
              }}
            >
              <option value="">None: the live world</option>
              {page.drafts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} ({d.changes.length})
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="muted m-0">
          {page.title ? `${page.title}${page.rehearsal ? " (rehearsal)" : ""}` : "No crisis has been activated. The geography is shown on its own."}
          {lost && " Not connected: this may be out of date."}
        </p>
      </div>
      {draft && <Notice>{as ? "Preview of the draft as this audience would receive it. Nothing is published." : "You are looking at a draft. Delegates and the projector still see the published world."}</Notice>}

      <div className={editing ? "editor-grid" : undefined}>
        <MapView surface="board" items={page.items} editor={mapEditor} />

        {editing && (
          <div className="editor-side">
            {!draft ? (
              <section className="panel" aria-label="New draft">
                <h2 className="editorial-heading">Start a draft</h2>
                <p className="muted m-0">Changes are made in a draft and reach nobody until you publish it.</p>
                <Field id="draft-title" label="Draft title" value={title} onChange={(e) => setTitle(e.target.value)} />
                <Field id="draft-reason" label="Correcting something already published? Say why" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button
                  disabled={busy || !title.trim()}
                  onClick={async () => {
                    if (await send({ type: "draft.create", title, basis: reason.trim() ? "correction" : "preparation", reason })) {
                      setTitle("");
                      setReason("");
                    }
                  }}
                >
                  Start draft
                </Button>
              </section>
            ) : (
              <section className="panel" aria-label="Draft">
                <h2 className="editorial-heading">{draft.title}</h2>
                <ul className="records">
                  {draft.changes.map((change) => (
                    <li key={change.entityId} className="row">
                      <span>
                        {change.op}: <b>{change.title}</b>
                      </span>
                      <Button variant="quiet" disabled={busy} onClick={() => inDraft("draft.remove", { entityId: change.entityId })}>
                        Remove from draft
                      </Button>
                    </li>
                  ))}
                </ul>
                {!draft.changes.length && <p className="muted m-0">Nothing changed yet.</p>}
                <div className="row">
                  <Button variant="quiet" disabled={busy || !draft.undoable} onClick={() => inDraft("draft.undo")}>
                    Undo
                  </Button>
                  <Gavel label="Publish draft" disabled={busy || !draft.changes.length || Boolean(page.problem)} onConfirm={() => void inDraft("draft.publish").then((ok) => ok && close())} />
                  <Gavel label="Discard draft" disabled={busy} onConfirm={() => void inDraft("draft.discard").then((ok) => ok && close())} />
                </div>
              </section>
            )}

            {draft && !form && (
              <UnitPicker
                onPickUnit={(unit) => {
                  const next = blank(unit.tool);
                  if (unit.echelon && unit.tool === "formation") next.echelon = unit.echelon;
                  start(next);
                }}
                onPickTool={(tool) => start(blank(tool))}
              />
            )}

            {draft && form && (
              <section className="panel zone-panel" aria-label="Object">
                <div className="panel-card-head">
                  <h2 className="editorial-heading">
                    {form.tool === "area" || form.tool === "region" || form.tool === "control"
                      ? form.entityId
                        ? "Edit Zone"
                        : "New Zone"
                      : `${form.entityId ? "Edit" : "New"} ${TOOL_GROUPS.flatMap(([, t]) => t).find(([t]) => t === form.tool)?.[1].toLowerCase() ?? "item"}`}
                  </h2>
                  <Button variant="quiet" aria-label="Close" onClick={close}>
                    ×
                  </Button>
                </div>
                {form.tool === "area" || form.tool === "region" || form.tool === "control" ? (
                  <>
                    <ZoneNameAndDescription form={form} onChange={set} />
                    <ZoneFormExtras form={form} delegations={page.delegations} onChange={set} />
                  </>
                ) : (
                  <Field id="f-name" label={isDocumentTool(form.tool) ? "Title" : "Name"} value={form.name} onChange={(e) => set({ name: e.target.value })} />
                )}

                {isDocumentTool(form.tool) && (
                  <>
                    <div className="field">
                      <label htmlFor="f-body">Text</label>
                      <textarea id="f-body" rows={6} value={form.body} onChange={(e) => set({ body: e.target.value })} />
                    </div>
                    <Field id="f-when" label="Dated (simulation time, UTC)" type="datetime-local" value={form.when} onChange={(e) => set({ when: e.target.value })} />
                  </>
                )}
                {form.tool === "publication" && <Field id="f-byline" label="Byline" value={form.byline} onChange={(e) => set({ byline: e.target.value })} />}
                {form.tool === "intelligence" && (
                  <>
                    <Field id="f-source" label="Source" value={form.source} onChange={(e) => set({ source: e.target.value })} />
                    <div className="row">
                      <div className="field">
                        <label htmlFor="f-confidence">Confidence</label>
                        <select id="f-confidence" value={form.confidence} onChange={(e) => set({ confidence: e.target.value })}>
                          {["low", "moderate", "high"].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label htmlFor="f-verification">Verification</label>
                        <select id="f-verification" value={form.verification} onChange={(e) => set({ verification: e.target.value })}>
                          {["unverified", "corroborated", "contradicted", "disproven"].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </>
                )}
                {(isDocumentTool(form.tool) || form.tool === "formation") && (
                  <details>
                    <summary>
                      {form.tool === "formation" ? "Stationed at a named place" : "Linked places"} ({form.locationIds.length})
                    </summary>
                    <div className="editor-checks">
                      {places.map((p) => (
                        <label key={p.id} className="check">
                          <input
                            type="checkbox"
                            checked={form.locationIds.includes(p.id)}
                            onChange={(e) => set({ locationIds: !e.target.checked ? form.locationIds.filter((x) => x !== p.id) : form.tool === "formation" ? [p.id] : [...form.locationIds, p.id] })}
                          />{" "}
                          {nameOf(p)}
                        </label>
                      ))}
                      {!places.length && <p className="muted m-0">Add a point or area first.</p>}
                    </div>
                  </details>
                )}
                {form.tool === "publication" && (
                  <details>
                    <summary>Related events ({form.relatedIds.length})</summary>
                    <div className="editor-checks">
                      {page.objects
                        .filter((o) => o.id !== form.entityId && (o.kind === "publication" || o.kind === "intelligence"))
                        .map((o) => (
                          <label key={o.id} className="check">
                            <input type="checkbox" checked={form.relatedIds.includes(o.id)} onChange={(e) => set({ relatedIds: e.target.checked ? [...form.relatedIds, o.id] : form.relatedIds.filter((x) => x !== o.id) })} /> {nameOf(o)}
                          </label>
                        ))}
                    </div>
                  </details>
                )}

                {ownsNational(form.tool) && (
                  <div className="field">
                    <label htmlFor="f-owner">Belongs to</label>
                    <select id="f-owner" value={form.delegationId ?? ""} onChange={(e) => set({ delegationId: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">No delegation</option>
                      {page.delegations.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {form.tool === "formation" && <Field id="f-echelon" label="Echelon" value={form.echelon} onChange={(e) => set({ echelon: e.target.value })} />}
                {form.tool === "control" && (
                  <>
                    <Field id="f-holder" label="Shown as held by" value={form.controller} onChange={(e) => set({ controller: e.target.value })} help="Fictional. Recognized boundaries do not change." />
                    <label className="check">
                      <input type="checkbox" checked={form.contested} onChange={(e) => set({ contested: e.target.checked })} /> Contested
                    </label>
                  </>
                )}
                {form.tool === "effect.transition" && (
                  <>
                    <Field id="f-from" label="Held before by" value={form.from} onChange={(e) => set({ from: e.target.value })} />
                    <Field id="f-to" label="Held after by" value={form.to} onChange={(e) => set({ to: e.target.value })} />
                  </>
                )}
                {effectOf(form.tool) && (
                  <label className="check">
                    <input type="checkbox" checked={form.repeat} onChange={(e) => set({ repeat: e.target.checked })} /> Keep playing (otherwise once)
                  </label>
                )}
                {(effectOf(form.tool) || !["formation", "publication", "intelligence"].includes(form.tool)) && (
                  <>
                    <div className="field">
                      <label htmlFor="f-layer">Layer</label>
                      <select id="f-layer" value={form.layer} onChange={(e) => set({ layer: e.target.value })}>
                        {LAYERS.map((l) => (
                          <option key={l} value={l}>
                            {OVERLAYS[l].label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {form.tool !== "area" && form.tool !== "region" && form.tool !== "control" && (
                      <div className="field">
                        <label htmlFor="f-note">Note (sent with a full disclosure)</label>
                        <textarea id="f-note" rows={3} value={form.note} onChange={(e) => set({ note: e.target.value })} />
                      </div>
                    )}
                  </>
                )}

                {(shapesFor(form.tool).length > 0 || target !== null) && (
                  <fieldset>
                    <legend>{typeof target === "number" ? `Shown shape for rule ${target + 1}` : "Shape"}</legend>
                    {shapesFor(form.tool).length > 1 && target !== null && (
                      <div className="row">
                        {shapesFor(form.tool).map((s) => (
                          <label key={s} className="check">
                            <input type="radio" name="shape" checked={form.shape === s} onChange={() => set({ shape: s, points: [] })} /> {SHAPES[s]}
                          </label>
                        ))}
                      </div>
                    )}
                    {target === null ? (
                      <Button variant="quiet" onClick={() => setTarget("shape")}>
                        {form.points.length ? "Edit the shape" : "Draw on the map"}
                      </Button>
                    ) : (
                      <>
                        <p className="muted m-0">Click the map to place {drawingType === "Point" ? "the point" : "corners in order"}. Drag one to move it.</p>
                        <div className="field">
                          <label htmlFor="f-coordinates">Positions (latitude, longitude; one per line)</label>
                          <textarea
                            id="f-coordinates"
                            key={coordinates}
                            rows={Math.min(8, (points?.length ?? 0) + 1)}
                            defaultValue={coordinates}
                            onBlur={(e) => {
                              const lines = e.target.value.split("\n").filter((l) => l.trim());
                              const parsed = lines.map((l) => l.split(",").map(Number));
                              if (parsed.some((p) => p.length !== 2 || !p.every(Number.isFinite) || Math.abs(p[0]!) > 90 || Math.abs(p[1]!) > 180)) return setError("Write each position as latitude, longitude.");
                              setError(null);
                              onPoints(parsed.map(([lat, lng]) => [lng!, lat!]));
                            }}
                          />
                        </div>
                        <div className="row">
                          <Button variant="quiet" disabled={!points?.length} onClick={() => onPoints(points!.slice(0, -1))}>
                            Remove last point
                          </Button>
                          <Button variant="quiet" disabled={!points?.length} onClick={() => onPoints([])}>
                            Clear
                          </Button>
                          <Button variant="quiet" onClick={() => setTarget(null)}>
                            Done drawing
                          </Button>
                        </div>
                      </>
                    )}
                  </fieldset>
                )}

                <Rules
                  report={form.tool === "intelligence"} rules={form.rules} delegations={page.delegations} own={ownsNational(form.tool) && form.delegationId !== null} drawing={typeof target === "number" ? target : null} onDraw={drawStandIn} onChange={(rules: Disclosure[]) => set({ rules })} />

                <div className="row">
                  <Button disabled={busy} onClick={() => void save()}>
                    {form.tool === "area" || form.tool === "region" || form.tool === "control" ? "Save zone" : "Save to draft"}
                  </Button>
                  <Button variant="quiet" onClick={close}>
                    Cancel
                  </Button>
                  <Button variant="quiet" disabled={busy || !draft.undoable} onClick={() => inDraft("draft.undo")}>
                    Undo
                  </Button>
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {page.title && (
        <section className="panel" aria-label="Objects">
          <h2 className="editorial-heading">{as ? "What this audience is sent" : "Everything in the world"}</h2>
          {!editing ? (
            <Items items={page.items} empty="Nothing." />
          ) : (
            <ul className="records">
              {page.objects.map((o) => (
                <li key={o.id} className="row">
                  <span>
                    <b>{nameOf(o)}</b> <span className="muted">{o.kind.replace("_", " ")}, {o.disclosure.length ? `${o.disclosure.length} disclosure rules` : "no disclosure rules"}</span>
                  </span>
                  <span className="row">
                    {open(o) && draft && (
                      <>
                        <Button variant="quiet" onClick={() => edit(o.id)}>
                          Edit
                        </Button>
                        <Button variant="quiet" disabled={busy} onClick={() => inDraft("draft.put", { change: { op: "retire", entityId: o.id, kind: o.kind } })}>
                          Retire
                        </Button>
                      </>
                    )}
                    <Button variant="quiet" onClick={() => void showHistory(o.id, nameOf(o))}>
                      History
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {past && editing && (
        <section className="panel" aria-label="Revision history">
          <h2 className="editorial-heading">History: {past.title}</h2>
          <ul className="records">
            {past.revisions.map((r) => (
              <li key={r.revision} className="row">
                <span>
                  Revision {r.revision}, {time.format(r.at)}: {r.retired ? "retired" : String(r.data.title ?? r.data.name)}
                </span>
                {!r.retired && (
                  <Button variant="quiet" disabled={busy || !draft} onClick={() => inDraft("draft.restore", { entityId: past.id, revision: r.revision })}>
                    Restore into draft
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {!past.revisions.length && <p className="muted m-0">Never published.</p>}
          <Button variant="quiet" onClick={() => setPast(null)}>
            Close history
          </Button>
        </section>
      )}
    </div>
  );
}
