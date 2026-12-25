"use client";

/**
 * The Situation Room's map. It has no controls of its own: what it shows and
 * where it looks come from the programme. Everything is drawn on this device.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Scene } from "@/lib/crisis/broadcast";
import type { Item } from "@/lib/crisis/views";
import { animates, effectsOf } from "@/lib/geo/effects";
import { Manifest } from "@/lib/geo/manifest";
import { anchor, boundsOf, overlayFeatures } from "@/lib/geo/overlays";
import { resolveQuality, type Camera, type Device, type Prefs } from "@/lib/geo/prefs";
import { buildStyle } from "@/lib/geo/style";
import { EffectsLayer } from "../../map/EffectsLayer";

const HOME: Camera = { center: [15, 22], zoom: 1.4, bearing: 0, pitch: 0 };
const FLIGHT_MS = 2200;
/** How long before a lost graphics context is rebuilt. Nobody is at the projector to reload it. */
const REBUILD_MS = 5000;

export function deviceNow(): Device {
  const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return { memory: n.deviceMemory, cores: n.hardwareConcurrency, saveData: n.connection?.saveData };
}

type Status = "loading" | "ready" | "missing" | "unsupported" | "lost";

export type StageMapProps = {
  items: Item[];
  scene: Scene;
  replay: { nonce: number; pinId: string | null };
  quality: Prefs["quality"];
  /** Share of the width covered by a panel on each side, so that the subject stays in view. */
  cover: { left: number; right: number };
  /** Given in the preview, where the chair frames the shot by hand. */
  onCamera?: (camera: Camera) => void;
};

export function StageMap({ items, scene, replay, quality, cover, onCamera }: StageMapProps) {
  const holder = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<{ map: MapLibreMap; Marker: typeof Marker; manifest: Manifest } | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [generation, setGeneration] = useState(0);
  const [reduced, setReduced] = useState(false);
  const [again, setAgain] = useState<{ nonce: number; only: string | null }>({ nonce: 0, only: null });

  // The same items arrive with every poll; only a real change redraws.
  const signature = JSON.stringify(items);
  const overlays = useMemo(() => overlayFeatures(JSON.parse(signature) as Item[]), [signature]);
  const effects = useMemo(() => effectsOf(JSON.parse(signature) as Item[]), [signature]);
  const hidden = scene.hidden.join("|");
  const level = resolveQuality(quality, typeof window === "undefined" ? {} : deviceNow());
  const still = reduced || level === "low";
  const shown = useMemo(() => effects.filter((e) => !hidden.split("|").includes(overlays.find((f) => f.properties.id === e.id)?.properties.layer ?? "")), [effects, overlays, hidden]);

  const interactive = Boolean(onCamera);
  const latest = useRef({ onCamera, overlays, scene, level });
  useEffect(() => {
    latest.current = { onCamera, overlays, scene, level };
  });
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const follow = () => setReduced(query.matches);
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);

  const styleOf = (manifest: Manifest) =>
    buildStyle({ manifest, origin: location.origin, theme: latest.current.scene.theme, globe: latest.current.scene.globe, quality: latest.current.level, hidden: latest.current.scene.hidden, overlays: latest.current.overlays });

  useEffect(() => {
    let stopped = false;
    let created: MapLibreMap | null = null;
    let rebuild: number | undefined;
    let framed: number | undefined;
    async function start() {
      const response = await fetch("/geo/manifest.json", { cache: "no-store" }).catch(() => null);
      const manifest = response?.ok ? Manifest.safeParse(await response.json().catch(() => null)) : null;
      if (stopped) return;
      if (!manifest?.success) {
        setStatus("missing");
        // The files may be on their way, or the server only just back.
        rebuild = window.setTimeout(() => setGeneration((n) => n + 1), 30_000);
        return;
      }
      if (!document.createElement("canvas").getContext("webgl2")) return setStatus("unsupported");
      const [maplibre, { Protocol }] = await Promise.all([import("maplibre-gl"), import("pmtiles")]);
      if (stopped || !holder.current) return;
      maplibre.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
      maplibre.removeProtocol("pmtiles");
      maplibre.addProtocol("pmtiles", new Protocol().tile);
      const low = latest.current.level === "low";
      try {
        created = new maplibre.Map({
          container: holder.current,
          style: styleOf(manifest.data),
          ...(latest.current.scene.camera ?? HOME),
          maxZoom: 11,
          interactive,
          attributionControl: { compact: true },
          fadeDuration: low ? 0 : 300,
          pixelRatio: low ? 1 : Math.min(window.devicePixelRatio, 2),
        });
      } catch {
        return setStatus("unsupported");
      }
      created.on("load", () => {
        setStatus("ready");
        setLive({ map: created!, Marker: maplibre.Marker, manifest: manifest.data });
      });
      created.on("webglcontextlost", () => {
        setStatus("lost");
        rebuild = window.setTimeout(() => setGeneration((n) => n + 1), REBUILD_MS);
      });
      // A tile that cannot be fetched is left out; the rest of the map stays.
      created.on("error", () => {});
      created.on("moveend", (event) => {
        // Only a move made by hand is a framing decision.
        if (!(event as { originalEvent?: unknown }).originalEvent) return;
        // A scroll wheel ends many small moves: the shot is reported once it rests.
        window.clearTimeout(framed);
        framed = window.setTimeout(() => {
          const c = created!.getCenter();
          latest.current.onCamera?.({ center: [c.lng, c.lat], zoom: created!.getZoom(), bearing: created!.getBearing(), pitch: created!.getPitch() });
        }, 500);
      });
    }
    void start();
    return () => {
      stopped = true;
      window.clearTimeout(rebuild);
      window.clearTimeout(framed);
      setLive(null);
      created?.remove();
    };
  }, [generation, interactive]);

  useEffect(() => {
    if (live) live.map.setStyle(styleOf(live.manifest));
  }, [live, overlays, scene.theme, scene.globe, hidden, level]);

  // Where to look: the chosen camera, or else everything released.
  const framing = JSON.stringify(scene.camera ?? boundsOf(overlays) ?? HOME);
  const { left, right } = cover;
  useEffect(() => {
    if (!live) return;
    const { map } = live;
    const width = map.getContainer().clientWidth;
    const padding = { top: 0, bottom: 0, left: width * left, right: width * right };
    const duration = still ? 0 : FLIGHT_MS;
    const target = JSON.parse(framing) as Camera | [[number, number], [number, number]];
    if (Array.isArray(target)) {
      const fitted = map.cameraForBounds(target, { padding: 60, maxZoom: 6 });
      map.easeTo({ ...(fitted ?? HOME), bearing: 0, pitch: 0, padding, duration });
    } else if (duration) map.flyTo({ ...target, padding, duration });
    else map.jumpTo({ ...target, padding });
  }, [live, framing, left, right, still]);

  // An event replayed: go to it, then play it.
  const played = useRef(replay.nonce);
  useEffect(() => {
    if (!live || replay.nonce === played.current) return;
    played.current = replay.nonce;
    const feature = latest.current.overlays.find((f) => f.properties.id === replay.pinId);
    if (feature) {
      const to = { center: anchor(feature.geometry), zoom: Math.max(live.map.getZoom(), 4) };
      if (still) live.map.jumpTo(to);
      else live.map.flyTo({ ...to, duration: FLIGHT_MS });
    }
    const timer = window.setTimeout(() => setAgain({ nonce: replay.nonce, only: replay.pinId }), feature && !still ? FLIGHT_MS : 0);
    return () => window.clearTimeout(timer);
  }, [live, replay.nonce, replay.pinId, still]);

  const marked = scene.pinId ?? replay.pinId;
  const pin = overlays.find((f) => f.properties.id === marked);
  const pinAt = pin ? JSON.stringify([anchor(pin.geometry), pin.properties.title]) : "";
  useEffect(() => {
    if (!live || !pinAt) return;
    const [position, title] = JSON.parse(pinAt) as [[number, number], string];
    const element = document.createElement("div");
    element.className = "sr-pin";
    element.appendChild(document.createElement("b")).textContent = title;
    const marker = new live.Marker({ element }).setLngLat(position).addTo(live.map);
    return () => void marker.remove();
  }, [live, pinAt]);

  return (
    <div className="sr-map" data-status={status}>
      <div ref={holder} className="sr-map-canvas" />
      {live && <EffectsLayer map={live.map} effects={shown} quality={level} animate={animates(level, still)} globe={scene.globe && level !== "low"} sketch={null} replay={again.nonce} only={again.only} />}
      {(status === "missing" || status === "unsupported" || status === "lost") && (
        <div className="sr-map-problem" role="status">
          <p>{status === "lost" ? "The map is being redrawn." : "This screen cannot draw the map."}</p>
          <ul>
            {overlays.slice(0, 12).map((f, i) => (
              <li key={`${f.properties.id} ${i}`}>{f.properties.title}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
