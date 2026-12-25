/**
 * A schematic of the fictional satellite registry. Rings, sizes and speeds are
 * chosen to be read, not to scale, and follow no orbital mechanics. Pure.
 */
import type { Item } from "../crisis/views";
import type { Orbit } from "../crisis/types";

/** Radius as a share of the drawing's half-width, how stretched, and seconds for one turn on screen. */
export const RINGS: Record<Orbit, { radius: number; stretch: number; period: number }> = {
  LEO: { radius: 0.4, stretch: 1, period: 24 },
  MEO: { radius: 0.58, stretch: 1, period: 48 },
  GEO: { radius: 0.76, stretch: 1, period: 96 },
  HEO: { radius: 0.92, stretch: 0.55, period: 72 },
};
export const EARTH = 0.26;
/** However large a constellation, no more marks than this stand for it, nor in all. */
export const PER_ASSET = 12;
export const MAX_MARKS = 600;

export type Mark = { id: string; title: string; orbit: Orbit; tilt: number; turn: number; phase: number; state: "ok" | "degraded" | "out"; lead: boolean };

const hash = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

/** Only assets given in full have an orbit to draw. Others are listed, never placed. */
export function marksOf(items: Item[]): Mark[] {
  const marks: Mark[] = [];
  for (const item of items) {
    const d = item.data as { orbit?: Orbit; inclination?: number; phase?: number; total?: number; outOfService?: number; condition?: string } | undefined;
    if (item.kind !== "space_asset" || !d?.orbit) continue;
    const total = d.total ?? 1;
    const drawn = Math.min(total, PER_ASSET);
    const lost = d.condition === "destroyed" || d.condition === "disabled" ? drawn : Math.ceil(((d.outOfService ?? 0) / total) * drawn);
    for (let i = 0; i < drawn && marks.length < MAX_MARKS; i++)
      marks.push({
        id: item.id,
        title: item.title,
        orbit: d.orbit,
        tilt: ((d.inclination ?? 45) * Math.PI) / 180,
        turn: ((hash(item.id) % 180) * Math.PI) / 180,
        phase: (((d.phase ?? 0) + (i * 360) / drawn) * Math.PI) / 180,
        state: i < lost ? "out" : d.condition === "degraded" ? "degraded" : "ok",
        lead: i === 0,
      });
  }
  return marks;
}

/** A point on a ring, in units of the half-width. `hidden`: behind the globe. */
export function place(orbit: Orbit, tilt: number, turn: number, angle: number) {
  const { radius, stretch } = RINGS[orbit];
  // Inclination flattens the ring as seen; a little height is always kept so it can be followed.
  const flat = 0.18 + 0.72 * Math.abs(Math.sin(tilt));
  // A stretched ring is offset, so that the globe sits towards one end of it.
  const x = radius * Math.cos(angle) + (stretch < 1 ? radius * 0.3 : 0);
  const y = radius * stretch * flat * Math.sin(angle);
  const sx = x * Math.cos(turn) - y * Math.sin(turn);
  const sy = x * Math.sin(turn) + y * Math.cos(turn);
  return { x: sx, y: sy, hidden: Math.sin(angle) < 0 && Math.hypot(sx, sy) < EARTH };
}

/** Where a mark is at a moment, in seconds. */
export const positionAt = (mark: Mark, seconds: number) => place(mark.orbit, mark.tilt, mark.turn, mark.phase + (seconds / RINGS[mark.orbit].period) * Math.PI * 2);
