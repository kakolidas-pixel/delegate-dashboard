"use client";

/** Pieces shared by the wall's compositions. Sizes are given at 1280 x 720 and scale with the frame. */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Clock, Who } from "@/lib/display/scenes";
import { remainingMs, totalMs } from "@/lib/procedure/timer";
import { qrPath } from "@/lib/qr";
import { formatClock, timeState } from "@/lib/time";
import { Placard, type Posture } from "../Placard";

/** A length on the 1280-wide drawing. */
export const u = (px: number) => `${px / 12.8}cqw`;

/** The server's clock minus this device's, and whether this screen is the wall itself (its title is the page heading). */
export const Wall = createContext({ offset: 0, main: false, });

export function Heading({ children, size = 60 }: { children: ReactNode; size?: number }) {
  const Tag = useContext(Wall).main ? "h1" : "p";
  return (
    <Tag className="wl-heading" style={{ fontSize: u(size) }}>
      {children}
    </Tag>
  );
}

/** Seconds left on a server clock, redrawn while it runs. */
export function useSeconds(clock: Clock | null) {
  const { offset } = useContext(Wall);
  const [now, setNow] = useState(() => Date.now());
  const running = clock?.status === "running";
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const every = running ? window.setInterval(tick, 200) : undefined;
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [running, clock?.startedAt, clock?.spentMs]);
  return clock ? remainingMs(clock, Math.max(now + offset, clock.startedAt ?? 0)) / 1000 : 0;
}

/** The ground is the clock: everything inside stands on the draining field. */
export function TimeGround({ clock, children, className = "" }: { clock: Clock | null; children: ReactNode; className?: string }) {
  const left = useSeconds(clock);
  const { phase, lit } = clock ? timeState(left, totalMs(clock) / 1000, clock.status === "paused") : { phase: "open", lit: 0 };
  return (
    <div className={`time wl-fill ${className}`} data-phase={phase} data-testid="wall-time" style={{ "--left": lit } as CSSProperties}>
      {children}
    </div>
  );
}

export function Digits({ clock, size }: { clock: Clock; size: number }) {
  const left = useSeconds(clock);
  return (
    <div className="digits" role="timer" style={{ fontSize: u(size) }}>
      {formatClock(left)}
    </div>
  );
}

export function Card({ who, width, posture, code }: { who: Who; width: number; posture?: Posture; code?: boolean }) {
  return <Placard name={code ? who.code : who.name} fullName={who.fullName} posture={posture ?? who.posture} width={u(width)} />;
}

/** The widest card, up to `max`, at which `count` of them fit the space. */
export function cardGrid(count: number, width: number, height: number, max = 300) {
  let best = { columns: 1, card: 0 };
  for (let columns = 1; columns <= 24; columns++) {
    const rows = Math.ceil(Math.max(1, count) / columns);
    const card = Math.min(max, (width - (columns - 1) * 16) / columns, 3 * (height / rows - 14));
    if (card > best.card) best = { columns, card };
  }
  return best;
}

export function Cards({ items, width, height, max }: { items: (Who & { spoken?: boolean })[]; width: number; height: number; max?: number }) {
  const { columns, card } = cardGrid(items.length, width, height, max);
  return (
    <ul className="wl-cards" style={{ gridTemplateColumns: `repeat(${columns}, ${u(card)})`, gap: `${u(14)} ${u(16)}` }}>
      {items.map((w) => (
        <li key={w.code} data-spoken={w.spoken || undefined}>
          {/* Three-letter codes once the cards are too narrow to read a name from the back. */}
          <Card who={w} width={card} code={card < 130} posture={w.spoken ? "absent" : undefined} />
        </li>
      ))}
    </ul>
  );
}

/** Sets the largest type size, between the two bounds, at which the words fit their box. */
export function Fit({ children, max, min = 28, className = "" }: { children: ReactNode; max: number; min?: number; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outer = box.current;
    const inner = text.current;
    if (!outer || !inner) return;
    const fit = () => {
      let [low, high] = [min, max];
      for (let i = 0; i < 8; i++) {
        const middle = (low + high) / 2;
        inner.style.fontSize = u(middle);
        if (inner.scrollHeight <= outer.clientHeight + 1 && inner.scrollWidth <= outer.clientWidth + 1) low = middle;
        else high = middle;
      }
      inner.style.fontSize = u(low);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    fit();
    void document.fonts.ready.then(fit);
    return () => observer.disconnect();
  }, [children, max, min]);
  return (
    <div ref={box} className={`wl-fit ${className}`}>
      <div ref={text}>{children}</div>
    </div>
  );
}

export function QrCode({ value, size }: { value: string; size: number }) {
  const { path, size: modules } = useMemo(() => qrPath(value), [value]);
  return (
    <svg className="wl-qr" viewBox={`0 0 ${modules} ${modules}`} style={{ width: u(size), height: u(size) }} role="img" aria-label={`QR code for ${value}`}>
      <rect width={modules} height={modules} fill="#ffffff" />
      <path d={path} fill="#000000" shapeRendering="crispEdges" />
    </svg>
  );
}
