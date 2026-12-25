/**
 * Symbolic effects on the fictional map, drawn on the viewer's own device. They
 * are pictures of an event the Board has declared. Nothing here models a weapon,
 * a range or a route: sizes are screen pixels and mean nothing on the ground.
 */
import type { EffectType } from "../crisis/types";
import type { Item } from "../crisis/views";
import type { Shape } from "./validate";
import type { Quality } from "./prefs";

export type Effect = { key: string; id: string; title: string; effect: EffectType; geometry: Shape; repeat: boolean; from?: string; to?: string };

/** Only a fully released effect animates. Anything less is a still shape, if it has one. */
export function effectsOf(items: Item[]): Effect[] {
  return items.flatMap((i) => {
    if (i.kind !== "effect" || i.level !== "full" || !i.data) return [];
    const d = i.data as { effect: EffectType; geometry: Shape; repeat?: boolean; from?: string; to?: string };
    // The key changes when the effect is revised, so a revision plays again.
    return [{ key: `${i.id} ${JSON.stringify(d)}`, id: i.id, title: i.title, effect: d.effect, geometry: d.geometry, repeat: Boolean(d.repeat), from: d.from, to: d.to }];
  });
}

export const PROFILES = {
  low: { animate: false, fps: 0, particles: 6 },
  standard: { animate: true, fps: 30, particles: 10 },
  cinematic: { animate: true, fps: 60, particles: 26 },
} as const satisfies Record<Quality, { animate: boolean; fps: number; particles: number }>;

export const animates = (quality: Quality, reducedMotion: boolean) => PROFILES[quality].animate && !reducedMotion;

export const SECONDS = 6;
/** Where in its cycle an effect is, or null once a single playing is over and the still picture stands. */
export function phase(effect: Pick<Effect, "repeat">, elapsed: number): number | null {
  if (effect.repeat) return (elapsed % SECONDS) / SECONDS;
  return elapsed >= 0 && elapsed < SECONDS ? elapsed / SECONDS : null;
}

const HOLDERS = ["#a0306b", "#2f6fb0", "#8a6d12", "#1f7a8c", "#6b4fa0", "#7a5c3e"];
/** The same fictional holder is the same colour on every screen. */
export const holderColour = (name: string) => HOLDERS[[...name].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % HOLDERS.length]!;

export type Project = (position: [number, number]) => [number, number] | null;

/** Draws one effect. `t` is its phase from 0 to 1, or null for the still picture. */
export function drawEffect(ctx: CanvasRenderingContext2D, effect: Effect, project: Project, t: number | null, particles: number) {
  const g = effect.geometry;
  const raw = g.type === "Point" ? [g.coordinates] : g.type === "LineString" ? g.coordinates : g.coordinates[0]!;
  const points = raw.map(project);
  if (points.some((p) => !p)) return;
  const path = points as [number, number][];
  const centre = path.reduce<[number, number]>(([a, b], [x, y]) => [a + x / path.length, b + y / path.length], [0, 0]);
  const trace = () => {
    ctx.beginPath();
    path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  };
  const ring = (radius: number, colour: string, alpha: number, width = 3) => {
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(centre[0], centre[1], radius, 0, Math.PI * 2);
    ctx.stroke();
  };
  ctx.save();
  switch (effect.effect) {
    case "strike": {
      if (t !== null) {
        for (let i = 0; i < 3; i++) {
          const u = t * 2 - i * 0.25;
          if (u > 0 && u < 1) ring(6 + u * 46, "#e2511f", 1 - u);
        }
      }
      // The still picture, and the mark left behind: an eight-pointed burst.
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#e2511f";
      ctx.lineWidth = 3;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(centre[0] + Math.cos(a) * 6, centre[1] + Math.sin(a) * 6);
        ctx.lineTo(centre[0] + Math.cos(a) * (i % 2 ? 11 : 16), centre[1] + Math.sin(a) * (i % 2 ? 11 : 16));
        ctx.stroke();
      }
      break;
    }
    case "emergency":
      ring(12, "#c0392b", 1);
      if (t !== null) for (const u of [(t * 4) % 1, (t * 4 + 0.5) % 1]) ring(12 + u * 30, "#c0392b", 1 - u);
      else ring(20, "#c0392b", 0.6);
      break;
    case "smoke":
      ctx.fillStyle = "#6f7471";
      for (let i = 0; i < particles; i++) {
        const u = t === null ? i / particles : (t + i / particles) % 1;
        ctx.globalAlpha = 0.42 * (1 - u);
        ctx.beginPath();
        ctx.arc(centre[0] + Math.sin(i * 2.4) * 14 + u * 18, centre[1] - u * 48 + Math.cos(i * 1.7) * 6, 5 + u * 13, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    case "disruption": {
      trace();
      ctx.clip();
      const xs = path.map((p) => p[0]);
      const ys = path.map((p) => p[1]);
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      ctx.globalAlpha = t === null ? 0.45 : 0.3 + 0.25 * Math.abs(Math.sin(t * Math.PI * 3));
      ctx.strokeStyle = "#5b2a86";
      ctx.lineWidth = 3;
      // Capped: zoomed far in, the hatching stays on screen rather than running for miles.
      const height = Math.min(bottom - top, 4000);
      for (let x = Math.max(left - height, -4000); x < Math.min(right, 6000); x += 14) {
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x + height, top + height);
        ctx.stroke();
      }
      break;
    }
    case "movement": {
      ctx.strokeStyle = "#10261f";
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = t === null ? 0 : -t * 140;
      trace();
      ctx.stroke();
      ctx.setLineDash([]);
      const lengths = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i]![0], p[1] - path[i]![1]));
      const total = lengths.reduce((a, b) => a + b, 0);
      // Still: one arrow at the far end. Moving: three travelling along the line.
      for (const u of t === null ? [1] : [t, (t + 0.33) % 1, (t + 0.66) % 1]) {
        let distance = u * total;
        let i = 0;
        while (i < lengths.length - 1 && distance > lengths[i]!) distance -= lengths[i++]!;
        const [a, b] = [path[i]!, path[i + 1]!];
        const along = lengths[i] ? Math.min(1, distance / lengths[i]!) : 0;
        ctx.save();
        ctx.translate(a[0] + (b[0] - a[0]) * along, a[1] + (b[1] - a[1]) * along);
        ctx.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
        ctx.fillStyle = "#e2511f";
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-7, -7);
        ctx.lineTo(-3, 0);
        ctx.lineTo(-7, 7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case "transition": {
      const blend = t === null ? 1 : Math.min(1, t * 1.5);
      trace();
      for (const [name, alpha] of [[effect.from, 1 - blend], [effect.to, blend]] as const) {
        if (!name || alpha <= 0) continue;
        ctx.globalAlpha = 0.38 * alpha;
        ctx.fillStyle = holderColour(name);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = holderColour(effect.to ?? effect.from ?? "");
      ctx.lineWidth = t === null ? 2 : 2 + 4 * (1 - blend);
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}
