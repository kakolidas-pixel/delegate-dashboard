"use client";

import { useEffect, useState, type ReactNode } from "react";
import { formatClock } from "@/lib/time";

export const when = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** A version 4 UUID. `crypto.randomUUID` is missing over plain http on a local network. */
export function requestKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The server's time as this device best knows it. Its own clock is not trusted. */
export function useServerNow(offset: number) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now() + offset);
    const first = window.setTimeout(tick, 0);
    const every = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [offset]);
  return now;
}

/** Display only: the server decides whether a proposal is in time. */
export function Deadline({ window: w, offset }: { window: { deadline: number; open: boolean } | null; offset: number }) {
  const now = useServerNow(offset);
  if (!w) return <span>No submission window yet</span>;
  if (!w.open || (now !== null && now >= w.deadline)) return <span>Submissions closed</span>;
  return (
    <span>
      Submissions close at {when(w.deadline)}
      {now !== null && ` (${formatClock(Math.ceil((w.deadline - now) / 1000))} left)`}
    </span>
  );
}

/** One numbered step of a task. */
export function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="step" aria-label={title}>
      <h2>
        <i aria-hidden>{n}</i>
        {title}
      </h2>
      {children}
    </section>
  );
}
