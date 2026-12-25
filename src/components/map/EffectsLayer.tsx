"use client";

/** A canvas over the map for effects and the editor's sketch. It takes no pointer events. */
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { drawEffect, phase, PROFILES, type Effect, type Project } from "@/lib/geo/effects";
import type { Quality } from "@/lib/geo/prefs";

const RAD = Math.PI / 180;
/** On the globe, what is on the far side is not drawn. */
const facing = (map: MapLibreMap, [lng, lat]: [number, number]) => {
  const c = map.getCenter();
  return Math.sin(lat * RAD) * Math.sin(c.lat * RAD) + Math.cos(lat * RAD) * Math.cos(c.lat * RAD) * Math.cos((lng - c.lng) * RAD) > 0.1;
};

export function EffectsLayer({ map, effects, quality, animate, globe, sketch, replay, only = null }: { map: MapLibreMap; effects: Effect[]; quality: Quality; animate: boolean; globe: boolean; sketch: [number, number][] | null; replay: number; /** A replay of this one record only. */ only?: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  /** When each effect began playing. Those present when the screen opened are not played again. */
  const started = useRef<Map<string, number> | null>(null);
  const replayed = useRef(replay);

  useEffect(() => {
    const node = canvas.current!;
    const ctx = node.getContext("2d");
    if (!ctx) return;
    const now = performance.now();
    const first = started.current === null;
    const seen = (started.current ??= new Map());
    const again = replayed.current !== replay;
    replayed.current = replay;
    for (const e of effects) if ((again && (!only || only === e.id)) || !seen.has(e.key)) seen.set(e.key, first ? -Infinity : now);
    // A screen left on for days must not remember every revision it has drawn.
    if (seen.size > effects.length) {
      const current = new Set(effects.map((e) => e.key));
      for (const key of seen.keys()) if (!current.has(key)) seen.delete(key);
    }

    let frame = 0;
    let last = 0;
    const paint = (time: number) => {
      const ratio = quality === "low" ? 1 : Math.min(window.devicePixelRatio, 2);
      const { clientWidth: w, clientHeight: h } = map.getContainer();
      if (node.width !== Math.round(w * ratio) || node.height !== Math.round(h * ratio)) {
        node.width = Math.round(w * ratio);
        node.height = Math.round(h * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const project: Project = (p) => {
        if (globe && !facing(map, p)) return null;
        const q = map.project(p);
        return [q.x, q.y];
      };
      let moving = false;
      for (const effect of effects) {
        // A repeating effect already on screen at opening still moves; its phase is taken from the page's clock.
        const from = seen.get(effect.key)!;
        const t = animate ? phase(effect, (time - (from === -Infinity && effect.repeat ? 0 : from)) / 1000) : null;
        moving ||= t !== null;
        drawEffect(ctx, effect, project, t, PROFILES[quality].particles);
      }
      if (sketch?.length) {
        ctx.save();
        ctx.strokeStyle = "#e2511f";
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        sketch.forEach((p, i) => {
          const q = map.project(p);
          if (i) ctx.lineTo(q.x, q.y);
          else ctx.moveTo(q.x, q.y);
        });
        ctx.stroke();
        ctx.restore();
      }
      node.dataset.moving = String(moving);
      return moving;
    };
    const tick = (time: number) => {
      if (time - last >= 1000 / (PROFILES[quality].fps || 1) - 2) {
        last = time;
        if (!paint(time)) return;
      }
      frame = requestAnimationFrame(tick);
    };
    const still = () => void paint(performance.now());
    still();
    if (animate) frame = requestAnimationFrame(tick);
    map.on("move", still);
    map.on("resize", still);
    return () => {
      cancelAnimationFrame(frame);
      map.off("move", still);
      map.off("resize", still);
    };
  }, [map, effects, quality, animate, globe, sketch, replay, only]);

  return <canvas ref={canvas} className="world-effects" aria-hidden="true" />;
}
