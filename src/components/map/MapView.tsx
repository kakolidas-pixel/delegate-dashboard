"use client";

/**
 * The map, on all three crisis screens. Everything is drawn on this device from
 * files on our own server. `items` must already be filtered for this viewer:
 * nothing here hides anything.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MapLibreMap, MapGeoJSONFeature, MapMouseEvent, Marker } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatIndicator, indicatorsOf, isNationKind } from "@/lib/crisis/indicators";
import { allocationsOf, READINESS, referenceCode, type Readiness } from "@/lib/crisis/registry";
import type { Item } from "@/lib/crisis/views";
import { documentsAt, isDocument, wordsOf } from "@/lib/geo/documents";
import { animates, effectsOf } from "@/lib/geo/effects";
import { Manifest, Place } from "@/lib/geo/manifest";
import { anchor, boundsOf, OVERLAY_IDS, OVERLAYS, overlayFeatures, type OverlayId } from "@/lib/geo/overlays";
import { BASE_GROUPS, defaultPrefs, loadPrefs, resolveQuality, savePrefs, type Device, type Prefs, type Surface } from "@/lib/geo/prefs";
import { searchPlaces } from "@/lib/geo/search";
import { buildStyle, INSPECTABLE } from "@/lib/geo/style";
import { THEME_IDS, THEMES } from "@/lib/geo/themes";
import { wrap } from "@/lib/geo/validate";
import { Button } from "../ui";
import { DocumentViewer } from "./DocumentViewer";
import { EffectsLayer } from "./EffectsLayer";
import { Inspector, type Inspection } from "./Inspector";
import { OrbitalView } from "./OrbitalView";

const HOME = { center: [15, 22] as [number, number], zoom: 1.4, bearing: 0, pitch: 0 };

function deviceNow(): Device {
  const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const handheld = window.matchMedia("(pointer: coarse) and (max-width: 900px)").matches;
  return { memory: n.deviceMemory, cores: n.hardwareConcurrency, saveData: n.connection?.saveData, handheld };
}
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const hasWebGl = () => Boolean(document.createElement("canvas").getContext("webgl2"));
const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

type Status = "loading" | "ready" | "missing" | "unsupported" | "lost";
const PROBLEMS: Record<Exclude<Status, "loading" | "ready">, string> = {
  missing: "The map files are not installed on the server (npm run geo:fetch, then geo:build). Everything else works.",
  unsupported: "This device or browser cannot draw the map. Everything it would show is listed in words.",
  lost: "The graphics system stopped drawing. Reload the page to bring the map back.",
};

/** What is selected on the map: identifiers only, or a piece of real geography. */
/** `record` asks for the record's own card even where there are documents about it. */
type Selection = { ids: string[]; position?: [number, number]; record?: boolean } | { geography: Inspection };

export type MapEditor = {
  /** The shape being drawn, or null when a click only inspects. */
  drawing: { type: "Point" | "LineString" | "Polygon"; points: [number, number][] } | null;
  onPoints: (points: [number, number][]) => void;
  onEdit: (id: string) => void;
};

type Found = Place & { id?: string };
const cameraOf = (m: MapLibreMap) => {
  const c = m.getCenter();
  return { center: [c.lng, c.lat] as [number, number], zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() };
};

/** What a click or a search landed on, for a screen with panels of its own. */
export type MapPick = { ids: string[] } | { title: string; kind: string; country: string | null };

export type MapProps = {
  surface: Surface;
  items: Item[];
  editor?: MapEditor;
  /** Returns true if the screen has shown it, so the map's own card stays away. */
  onPick?: (pick: MapPick) => boolean;
  /** Moves to a record. A new `nonce` moves again. */
  focus?: { id: string; nonce: number } | null;
  /** Opens a record or document in its card, without moving the map. */
  open?: { id: string; nonce: number } | null;
  /** The card was closed. */
  onDismiss?: () => void;
  /** Offers the full record from a record's card. */
  onRecord?: (id: string) => void;
  /** When set, clicking the map picks a custom [lng, lat] point instead of inspecting. */
  onPointPick?: ((lngLat: [number, number]) => void) | null;
  /** Optional extra controls rendered in the map's side panel. */
  sideExtra?: ReactNode;
};

export function MapView({ surface, items, editor, onPick, focus, open, onDismiss, onRecord, onPointPick, sideExtra }: MapProps) {
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(() => defaultPrefs(surface));
  const [selection, setSelection] = useState<Selection | null>(null);
  const [chosen, setChosen] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [ready, setReady] = useState<{ map: MapLibreMap; Marker: typeof Marker } | null>(null);
  const [replay, setReplay] = useState(0);
  const [reduced, setReduced] = useState(false);
  /** Where the reader was before a related document moved the map. */
  const home = useRef<ReturnType<typeof cameraOf> | null>(null);
  const [query, setQuery] = useState("");
  const [gazetteer, setGazetteer] = useState<Place[] | null>(null);
  const [tileTrouble, setTileTrouble] = useState(false);
  const [orbit, setOrbit] = useState(false);
  const [opened, setOpened] = useState(0);
  /** A map scrolled or switched out of sight draws no effects. */
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    if (!holder.current || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver((entries) => setSeen(entries.at(-1)!.isIntersecting));
    watcher.observe(holder.current);
    return () => watcher.disconnect();
  }, []);

  // The same items arrive again with every poll; only a real change redraws.
  const signature = JSON.stringify(items);
  const overlays = useMemo(() => overlayFeatures(JSON.parse(signature) as Item[]), [signature]);
  const effects = useMemo(() => effectsOf(JSON.parse(signature) as Item[]), [signature]);
  const latest = useRef({ overlays, prefs, editor, onPick, items, onPointPick });
  useEffect(() => {
    latest.current = { overlays, prefs, editor, onPick, items, onPointPick };
  });
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const follow = () => setReduced(query.matches);
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);

  const styleFor = useCallback(
    (m: Manifest, p: Prefs, features: typeof overlays) =>
      buildStyle({ manifest: m, origin: location.origin, theme: p.theme, globe: p.globe, quality: resolveQuality(p.quality, deviceNow()), hidden: p.hidden, overlays: features }),
    [],
  );

  const change = useCallback(
    (patch: Partial<Prefs>) =>
      setPrefs((current) => {
        const next = { ...current, ...patch };
        savePrefs(surface, next, storage());
        return next;
      }),
    [surface],
  );

  useEffect(() => {
    let stopped = false;
    let created: MapLibreMap | null = null;
    async function start() {
      const saved = loadPrefs(surface, storage());
      const response = await fetch("/geo/manifest.json", { cache: "no-store" }).catch(() => null);
      const parsed = response?.ok ? Manifest.safeParse(await response.json().catch(() => null)) : null;
      if (stopped) return;
      if (!parsed?.success) return setStatus("missing");
      if (!hasWebGl()) return setStatus("unsupported");
      const [maplibre, { Protocol }] = await Promise.all([import("maplibre-gl"), import("pmtiles")]);
      if (stopped || !holder.current) return;
      maplibre.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
      // One handler for the page, however many maps it opens.
      maplibre.removeProtocol("pmtiles");
      maplibre.addProtocol("pmtiles", new Protocol().tile);
      const low = resolveQuality(saved.quality, deviceNow()) === "low";
      try {
        created = new maplibre.Map({
          container: holder.current,
          style: styleFor(parsed.data, saved, latest.current.overlays),
          ...(saved.camera ?? HOME),
          maxZoom: 11,
          attributionControl: { compact: true },
          fadeDuration: low || calm() ? 0 : 300,
          pixelRatio: low ? 1 : Math.min(window.devicePixelRatio, 2),
          // A page that scrolls must still scroll past the map on a phone.
          cooperativeGestures: surface === "delegate",
        });
      } catch {
        return setStatus("unsupported");
      }
      created.addControl(new maplibre.NavigationControl({ visualizePitch: true }), "top-right");
      created.addControl(new maplibre.ScaleControl({ unit: "metric" }), "bottom-left");
      created.on("load", () => {
        setStatus("ready");
        setReady({ map: created!, Marker: maplibre.Marker });
      });
      created.on("webglcontextlost", () => setStatus("lost"));
      // A tile that cannot be fetched is reported, and the rest of the map stays.
      created.on("error", () => setTileTrouble(true));
      created.on("moveend", () => {
        const c = created!.getCenter();
        change({ camera: { center: [c.lng, c.lat], zoom: created!.getZoom(), bearing: created!.getBearing(), pitch: created!.getPitch() } });
      });
      created.on("click", (event: MapMouseEvent) => {
        if (latest.current.onPointPick) {
          const point = wrap([event.lngLat.lng, event.lngLat.lat]);
          return latest.current.onPointPick(point);
        }
        const drawing = latest.current.editor?.drawing;
        if (drawing) {
          const point = wrap([event.lngLat.lng, event.lngLat.lat]);
          return latest.current.editor!.onPoints(drawing.type === "Point" ? [point] : [...drawing.points, point]);
        }
        setBrowsing(false);
        setChosen("");
        const hit = pick(created!, event);
        setSelection(hit && latest.current.onPick && handOff(hit, latest.current.items, latest.current.onPick) ? null : hit);
      });
      map.current = created;
      setPrefs(saved);
      setManifest(parsed.data);
    }
    void start();
    return () => {
      stopped = true;
      map.current = null;
      setReady(null);
      created?.remove();
    };
  }, [surface, styleFor, change]);

  const { theme, globe, quality } = prefs;
  const hidden = prefs.hidden.join("|");
  useEffect(() => {
    if (manifest) map.current?.setStyle(styleFor(manifest, latest.current.prefs, overlays));
  }, [manifest, overlays, theme, globe, quality, hidden, styleFor]);
  useEffect(() => {
    if (manifest) map.current?.setPixelRatio(resolveQuality(quality, deviceNow()) === "low" ? 1 : Math.min(window.devicePixelRatio, 2));
  }, [manifest, quality]);

  const move = (target: { center: [number, number]; zoom: number; bearing?: number; pitch?: number }) => {
    if (calm() || prefs.motion === "reduced") map.current?.jumpTo(target);
    else map.current?.flyTo({ ...target, duration: 1200 });
  };

  async function loadGazetteer() {
    if (gazetteer || !manifest) return;
    const response = await fetch(`/geo/${manifest.search.file}`).catch(() => null);
    const parsed = response?.ok ? Place.array().safeParse(await response.json().catch(() => null)) : null;
    if (parsed?.success) setGazetteer(parsed.data);
  }
  const places = useMemo(
    () => [...overlays.map((f): Found => ({ n: f.properties.title, k: "object", c: OVERLAYS[f.properties.layer].label, p: anchor(f.geometry), z: 6, id: f.properties.id })), ...(gazetteer ?? [])],
    [overlays, gazetteer],
  );
  const results = searchPlaces(places, query);

  function go(place: Found) {
    move({ center: place.p, zoom: place.z });
    setQuery("");
    setBrowsing(false);
    setChosen("");
    setSelection(place.id ? { ids: [place.id], position: place.p } : { geography: { title: place.n, kind: place.k, facts: place.c ? [["Country", place.c]] : [], position: place.p } });
  }

  if (open && open.nonce !== opened) {
    setOpened(open.nonce);
    const item = items.find((i) => i.id === open.id);
    if (item) {
      const feature = overlays.find((f) => f.properties.id === item.id);
      setSelection({ ids: [item.id], position: feature && anchor(feature.geometry), record: !isDocument(item) });
      setBrowsing(false);
      setChosen(isDocument(item) ? item.id : "");
      setOrbit(false);
    }
  }

  // Looked up afresh from the latest items: nothing already withdrawn is kept on screen.
  const picked = selection && "ids" in selection ? selection.ids.flatMap((id) => items.find((i) => i.id === id) ?? []) : [];
  const every = items.filter(isDocument);
  const asRecord = !browsing && !!selection && "ids" in selection && !!selection.record;
  const documents = browsing ? documentsAt(items, every.map((i) => i.id)) : asRecord ? [] : documentsAt(items, picked.map((i) => i.id));
  const lead = picked[0];
  const inspection: Inspection | null =
    selection && "geography" in selection
      ? selection.geography
      : selection && lead && !documents.length
        ? {
            title: lead.title,
            kind: String(lead.data?.form ?? lead.kind).replace("_", " "),
            facts: [
              ...(lead.level === "full" ? [] : [["Disclosure", lead.level] as [string, string]]),
              ...(typeof lead.data?.controller === "string" ? [["Shown as held by", lead.data.controller] as [string, string]] : []),
              ...registryFacts(lead, items),
              ...picked.slice(1).map((o): [string, string] => ["Also here", o.title]),
            ],
            text: wordsOf(lead) || undefined,
            position: selection.position,
            fictional: true,
          }
        : null;

  function dismiss() {
    setSelection(null);
    setBrowsing(false);
    setChosen("");
    // Zoom, bearing and layers come back as they were left, if reading moved them.
    if (home.current) move(home.current);
    home.current = null;
    onDismiss?.();
  }
  /** Moves to what the card describes; closing it moves back. */
  function locate(position: [number, number]) {
    if (!map.current) return;
    home.current ??= cameraOf(map.current);
    move({ center: position, zoom: Math.max(map.current.getZoom(), 4) });
  }
  function follow(item: Item) {
    setChosen(item.id);
    if (!documents.some((d) => d.id === item.id)) setBrowsing(true);
    const feature = overlays.find((f) => f.properties.id === item.id);
    if (!feature || !map.current) return;
    home.current ??= cameraOf(map.current);
    move({ center: anchor(feature.geometry), zoom: Math.max(map.current.getZoom(), 4) });
  }

  useEffect(() => {
    if (!ready || !focus) return;
    const feature = latest.current.overlays.find((f) => f.properties.id === focus.id);
    if (!feature) return;
    const target = { center: anchor(feature.geometry), zoom: Math.max(ready.map.getZoom(), 4) };
    if (calm() || latest.current.prefs.motion === "reduced") ready.map.jumpTo(target);
    else ready.map.flyTo({ ...target, duration: 1200 });
  }, [ready, focus]);

  // Corners being drawn can be dragged.
  const drawing = editor?.drawing ?? null;
  const sketch = useMemo(() => (drawing ? (drawing.type === "Polygon" && drawing.points.length > 2 ? [...drawing.points, drawing.points[0]!] : drawing.points) : null), [drawing]);
  useEffect(() => {
    if (!ready || !drawing) return;
    const markers = drawing.points.map((point, i) => {
      const element = document.createElement("span");
      element.className = "world-vertex";
      element.title = `Point ${i + 1}: drag to move`;
      const marker = new ready.Marker({ element, draggable: true }).setLngLat(point).addTo(ready.map);
      marker.on("dragend", () => {
        const at = marker.getLngLat();
        latest.current.editor!.onPoints(drawing.points.map((p, j) => (j === i ? wrap([at.lng, at.lat]) : p)));
      });
      return marker;
    });
    return () => markers.forEach((marker) => marker.remove());
  }, [ready, drawing]);

  function fit() {
    const bounds = boundsOf(overlays);
    if (bounds) map.current?.fitBounds(bounds, { padding: 60, maxZoom: 6, duration: calm() || prefs.motion === "reduced" ? 0 : 900 });
  }

  const toggle = (name: string) => change({ hidden: prefs.hidden.includes(name) ? prefs.hidden.filter((h) => h !== name) : [...prefs.hidden, name] });
  const level = resolveQuality(prefs.quality, typeof window === "undefined" ? {} : deviceNow());
  const still = reduced || prefs.motion === "reduced";
  const animate = seen && animates(level, still);
  const shownEffects = useMemo(() => effects.filter((e) => !hidden.split("|").includes(overlays.find((f) => f.properties.id === e.id)?.properties.layer ?? "")), [effects, overlays, hidden]);
  const present = OVERLAY_IDS.filter((o) => overlays.some((f) => f.properties.layer === o));
  const problem = status === "loading" || status === "ready" ? null : PROBLEMS[status];
  const inputs = `map-${surface}`;
  const inSpace = items.some((i) => i.kind === "space_asset");
  const orbiting = orbit && inSpace;

  return (
    <section className={`world ${surface}`} aria-label="World map" data-status={status}>
      {problem && (
        <p className="notice" role="status">
          {problem}
        </p>
      )}
      <div className="world-layout">
        <aside className="world-side" aria-label="Map controls">
          {sideExtra}
          {inSpace && (
            <Button variant="quiet" aria-pressed={orbiting} onClick={() => setOrbit(!orbiting)}>
              {orbiting ? "Back to the map" : "Orbital view"}
            </Button>
          )}
          {manifest && !orbiting && (
            <div className="world-bar">
              <div className="field world-search">
                <label htmlFor={`${inputs}-search`}>Find a place</label>
                <input
                  id={`${inputs}-search`}
                  type="search"
                  autoComplete="off"
                  value={query}
                  placeholder="Country, city, sea"
                  onFocus={() => void loadGazetteer()}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && results[0]) go(results[0]);
                    if (e.key === "Escape") setQuery("");
                  }}
                />
                {results.length > 0 && (
                  <ul className="world-results" aria-label="Places found">
                    {results.map((r, i) => (
                      <li key={`${r.k}-${r.n}-${i}`}>
                        <button type="button" onClick={() => go(r)}>
                          <b>{r.n}</b> <span>{r.k === "object" ? r.c : [r.k, r.c].filter(Boolean).join(", ")}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="field">
                <label htmlFor={`${inputs}-theme`}>Appearance</label>
                <select id={`${inputs}-theme`} value={prefs.theme} onChange={(e) => change({ theme: e.target.value as Prefs["theme"] })}>
                  {THEME_IDS.filter((t) => t !== "satellite" || manifest.satellite).map((t) => (
                    <option key={t} value={t}>
                      {THEMES[t].label}
                    </option>
                  ))}
                </select>
              </div>
              <details className="world-layers">
                <summary className="btn quiet">Layers and view</summary>
                <div>
                  <fieldset>
                    <legend>Geography</legend>
                    {Object.entries(BASE_GROUPS).map(([id, label]) => (
                      <label key={id} className="check">
                        <input type="checkbox" checked={!prefs.hidden.includes(id)} onChange={() => toggle(id)} /> {label}
                      </label>
                    ))}
                  </fieldset>
                  <fieldset>
                    <legend>Scenario (fictional)</legend>
                    {OVERLAY_IDS.map((id: OverlayId) => (
                      <label key={id} className="check">
                        <input type="checkbox" checked={!prefs.hidden.includes(id)} onChange={() => toggle(id)} />
                        <i style={{ background: OVERLAYS[id].color }} aria-hidden="true">
                          {OVERLAYS[id].mark}
                        </i>
                        {OVERLAYS[id].label}
                        {present.includes(id) ? "" : " (nothing)"}
                      </label>
                    ))}
                  </fieldset>
                  <fieldset>
                    <legend>View</legend>
                    <label className="check">
                      <input type="checkbox" checked={prefs.globe} onChange={(e) => change({ globe: e.target.checked })} /> Globe
                    </label>
                    <div className="field">
                      <label htmlFor={`${inputs}-quality`}>Drawing quality</label>
                      <select id={`${inputs}-quality`} value={prefs.quality} onChange={(e) => change({ quality: e.target.value as Prefs["quality"] })}>
                        <option value="auto">Automatic</option>
                        <option value="low">Low: flat, still effects</option>
                        <option value="standard">Standard</option>
                        <option value="cinematic">Cinematic</option>
                      </select>
                    </div>
                    <label className="check">
                      <input type="checkbox" checked={prefs.motion === "reduced"} onChange={(e) => change({ motion: e.target.checked ? "reduced" : "system" })} /> Reduce motion
                    </label>
                    {reduced && <p className="muted m-0">This device asks for reduced motion, so effects are still.</p>}
                    <p className="muted m-0">Boundaries follow control on the ground as Natural Earth records it; dashed lines are disputed. They take no position.</p>
                  </fieldset>
                </div>
              </details>
              <Button variant="quiet" onClick={() => move(HOME)}>
                World view
              </Button>
              <Button variant="quiet" disabled={!overlays.length} onClick={fit}>
                Show scenario
              </Button>
              {every.length > 0 && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setSelection({ ids: [], position: HOME.center });
                    setBrowsing(true);
                    setChosen("");
                  }}
                >
                  Documents ({every.length})
                </Button>
              )}
              {effects.length > 0 && animate && (
                <Button variant="quiet" onClick={() => setReplay((n) => n + 1)}>
                  Replay effects
                </Button>
              )}
            </div>
          )}
        </aside>
        <div className="world-main">
          {orbiting && <OrbitalView items={items} still={still} />}
          {/* Without a map the cards are still read; only the drawing is missing. */}
          <div className="world-stage" data-flat={status === "missing" || status === "unsupported" ? "" : undefined} hidden={orbiting || ((status === "missing" || status === "unsupported") && !selection)} data-drawing={drawing || onPointPick ? "" : undefined} data-profile={level} data-animating={animate}>
            <div ref={holder} className="world-canvas" />
            {ready && <EffectsLayer map={ready.map} effects={shownEffects} quality={level} animate={animate} globe={prefs.globe && level !== "low"} sketch={sketch} replay={replay} />}
            {status === "loading" && <p className="world-loading">Loading the map…</p>}
            {inspection && (
              <Inspector
                inspection={inspection}
                autoFocus={asRecord}
                onClose={dismiss}
                onEdit={editor && lead ? () => editor.onEdit(lead.id) : undefined}
                onLocate={asRecord && inspection.position && ready ? () => locate(inspection.position!) : undefined}
                onRecord={onRecord && lead ? () => onRecord(lead.id) : undefined}
              />
            )}
            {selection && documents.length > 0 && (
              <DocumentViewer
                heading={browsing ? "All documents" : (picked.find((i) => !isDocument(i))?.title ?? "Documents here")}
                documents={documents}
                items={items}
                chosen={chosen}
                onChoose={setChosen}
                onRelated={follow}
                onClose={dismiss}
                onEdit={editor?.onEdit}
              />
            )}
          </div>
          {tileTrouble && status === "ready" && (
            <p className="muted m-0" role="status">
              Part of the map could not be loaded. Move the map to try again.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/** Documents keep the map's own reader, which leaves the camera where it was. */
function handOff(selection: Selection, items: Item[], onPick: (pick: MapPick) => boolean): boolean {
  if ("geography" in selection) {
    const { title, kind, facts } = selection.geography;
    const country = facts.find(([term]) => term === "Country")?.[1] ?? (/countr|sovereign/i.test(kind) ? title : null);
    return onPick({ title, kind, country });
  }
  return !items.some((i) => selection.ids.includes(i.id) && isDocument(i)) && onPick({ ids: selection.ids });
}

/** A record's main facts, from what this viewer was sent and nothing else. */
function registryFacts(lead: Item, items: Item[]): [string, string][] {
  const d = lead.data;
  if (!d) return [];
  const facts = (...pairs: [string, unknown][]) => pairs.flatMap(([term, v]): [string, string][] => (typeof v === "string" && v ? [[term, v.replaceAll("_", " ")]] : typeof v === "number" ? [[term, String(v)]] : []));
  const reference: [string, string][] = lead.own ? [["Reference", referenceCode(lead.kind, lead.id)]] : [];
  const equipment = items.filter((i) => i.kind === "equipment" && i.data);
  if (lead.kind === "formation")
    return [
      ...reference,
      ["Echelon", String(d.echelon)],
      ["Condition", String(d.condition)],
      ["Readiness", READINESS[d.readiness as Readiness] ?? "Ready"],
      ["Availability", d.available === false ? "Not available" : "Available"],
      ...equipment.flatMap((e) => allocationsOf(e.data!).flatMap((x): [string, string][] => (x.formationId === lead.id ? [["Holds", `${x.quantity} × ${e.title}`]] : []))),
    ];
  if (lead.kind === "equipment") return [...reference, ...facts(["Category", d.category], ["Held", d.quantity], ["Unavailable", d.unavailable], ["Condition", d.condition])];
  if (lead.kind === "space_asset") return [...reference, ...facts(["Orbit", d.orbit], ["Mission", d.mission], ["Condition", d.condition], ["Operator", d.operator])];
  if (lead.kind === "cyber_system") return [...reference, ...facts(["Sector", d.sector], ["Status", d.status], ["Availability", d.availability], ["Integrity", d.integrity], ["Resilience", d.resilience])];
  if (isNationKind(lead.kind)) return [...reference, ...indicatorsOf(lead.kind).flatMap((i): [string, string][] => (typeof d[i.key] === "number" ? [[i.label, formatIndicator(d[i.key], i.unit)]] : []))];
  if (d.form !== "installation") return reference;
  const here = items.filter((i) => i.kind === "formation" && (i.data?.locationId === lead.id || (i.data?.installationIds as string[] | undefined)?.includes(lead.id)));
  return [...reference, ...facts(["Type", d.category], ["Condition", d.condition]), ...here.map((i): [string, string] => ["Formation", i.title])];
}

/** What is under a click: the fictional matter there, or else the real geography. */
function pick(map: MapLibreMap, event: MapMouseEvent): Selection | null {
  const layers = INSPECTABLE.filter((l) => map.getLayer(l));
  const { x, y } = event.point;
  // A little slack, so that a fingertip finds a city.
  const found = map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers });
  const hit = [...found].sort((a, b) => layers.indexOf(a.layer.id) - layers.indexOf(b.layer.id))[0] as MapGeoJSONFeature | undefined;
  if (!hit) return null;
  const position: [number, number] = [event.lngLat.lng, event.lngLat.lat];
  const p = hit.properties as Record<string, string | number>;
  // Everything stacked at this pin, the pin's own first.
  if (hit.source === "overlay") return { ids: String(p.ids).split(",").sort((a, b) => Number(b === p.id) - Number(a === p.id)), position };
  if (!p.name) return null;
  const facts: [string, string][] = [];
  if (p.country) facts.push(["Country", String(p.country)]);
  if (p.sovereign && p.sovereign !== p.name) facts.push(["Sovereignty", String(p.sovereign)]);
  if (p.continent) facts.push(["Continent", String(p.continent)]);
  if (Number(p.population) > 0) facts.push(["Population (estimate)", Number(p.population).toLocaleString("en-US")]);
  return { geography: { title: String(p.name), kind: String(p.kind ?? ""), facts, position } };
}
