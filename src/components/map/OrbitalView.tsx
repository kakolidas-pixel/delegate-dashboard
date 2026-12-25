"use client";

/** The orbital schematic, drawn by this device from the assets it was sent. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "@/lib/crisis/views";
import { EARTH, marksOf, place, positionAt, RINGS, type Mark } from "@/lib/geo/orbits";
import { ORBITS, type Orbit } from "@/lib/crisis/types";

const FRAME_MS = 1000 / 30;

function draw(context: CanvasRenderingContext2D, size: number, colour: string, marks: Mark[], seconds: number) {
  const half = size / 2;
  context.clearRect(0, 0, size, size);
  context.strokeStyle = context.fillStyle = colour;
  context.lineWidth = 1;
  context.font = `${Math.max(11, size / 45)}px system-ui, sans-serif`;
  const at = (p: { x: number; y: number }) => [half + p.x * half, half + p.y * half] as const;

  context.globalAlpha = 0.18;
  context.beginPath();
  context.arc(half, half, EARTH * half, 0, Math.PI * 2);
  context.fill();

  // One ring for each asset, however many marks it has.
  context.globalAlpha = 0.3;
  for (const m of marks) {
    if (!m.lead) continue;
    context.beginPath();
    for (let i = 0; i <= 72; i++) context.lineTo(...at(place(m.orbit, m.tilt, m.turn, (i / 72) * Math.PI * 2)));
    context.stroke();
  }

  context.globalAlpha = 1;
  context.lineWidth = 2;
  for (const m of marks) {
    const position = positionAt(m, seconds);
    if (position.hidden) continue;
    const [x, y] = at(position);
    const r = Math.max(3, size / 160);
    context.beginPath();
    // Filled, hollow or crossed: the state does not rest on colour.
    if (m.state === "out") {
      context.moveTo(x - r, y - r);
      context.lineTo(x + r, y + r);
      context.moveTo(x + r, y - r);
      context.lineTo(x - r, y + r);
      context.stroke();
    } else {
      context.arc(x, y, r, 0, Math.PI * 2);
      if (m.state === "ok") context.fill();
      else context.stroke();
    }
    if (m.lead) context.fillText(m.title, x + r + 3, y - r);
  }
}

export function OrbitalView({ items, still = false, compact = false }: { items: Item[]; still?: boolean; compact?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [reduced, setReduced] = useState(false);
  // The same items arrive with every poll; only a real change restarts the drawing.
  const signature = JSON.stringify(items.filter((i) => i.kind === "space_asset"));
  const marks = useMemo(() => marksOf(JSON.parse(signature) as Item[]), [signature]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const follow = () => setReduced(query.matches);
    follow();
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    let frame = 0;
    let last = -FRAME_MS;
    let size = 0;
    let colour = "";
    const paint = (ms: number) => draw(context, size, colour, marks, still || reduced ? 0 : ms / 1000);
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio, 2);
      size = element.clientWidth;
      element.width = element.height = size * ratio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      colour = getComputedStyle(element).color;
      paint(performance.now());
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const loop = (ms: number) => {
      if (ms - last >= FRAME_MS) {
        last = ms;
        paint(ms);
      }
      frame = requestAnimationFrame(loop);
    };
    if (!still && !reduced) frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [marks, still, reduced]);

  const assets = items.filter((i) => i.kind === "space_asset");
  const count = (orbit: Orbit) => assets.filter((a) => a.data?.orbit === orbit).length;

  return (
    <figure className={`orbital ${compact ? "compact" : ""}`}>
      <canvas ref={canvas} role="img" aria-label={`Schematic of fictional orbits: ${(Object.keys(RINGS) as Orbit[]).map((o) => `${count(o)} in ${ORBITS[o]}`).join(", ")}.`} />
      <figcaption>
        Schematic, not to scale (fictional). Filled: in service. Hollow: degraded. Cross: out of service.
        {!compact && (
          <ul>
            {assets.map((a) => (
              <li key={a.id}>
                <b>{a.title}</b> {a.data?.orbit ? ORBITS[a.data.orbit as Orbit] : "Orbit not disclosed: not drawn"}
              </li>
            ))}
          </ul>
        )}
      </figcaption>
    </figure>
  );
}
