"use client";

import { useEffect, useState } from "react";
import { formatIndicator, indicatorsOf, isNationKind } from "@/lib/crisis/indicators";
import { STANDINGS } from "@/lib/crisis/types";
import type { Item } from "@/lib/crisis/views";
import { Paper } from "../ui";

const conference = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const simulation = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export const simulationLabel = (time: number) => `${simulation.format(time)} UTC`;

export function left(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The server's time, followed on this device. Null until mounted, so the first render matches the server's. */
export function useServerNow(serverNow: number) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const offset = serverNow - Date.now();
    const tick = () => setNow(Date.now() + offset);
    const first = window.setTimeout(tick, 0);
    const every = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [serverNow]);
  return now;
}

export function Clocks({ serverNow, sim }: { serverNow: number; sim: { time: number; rate: number; running: boolean } | null }) {
  const now = useServerNow(serverNow);
  return (
    <dl className="masthead-facts">
      <div>
        <dt>Conference time</dt>
        <dd>{now === null ? "" : conference.format(now)}</dd>
      </div>
      {sim && (
        <div>
          <dt>Simulation time{sim.running ? "" : " (stopped)"}</dt>
          <dd>{simulationLabel(sim.running && now !== null ? sim.time + (now - serverNow) * sim.rate : sim.time)}</dd>
        </div>
      )}
    </dl>
  );
}

export function Items({ items, empty }: { items: Item[]; empty: string }) {
  if (!items.length) return empty ? <p className="muted">{empty}</p> : null;
  return (
    <ul className="records">
      {items.map((item) => (
        <li key={item.id}>
          <Paper title={typeof item.data?.standing === "string" ? STANDINGS[item.data.standing as keyof typeof STANDINGS] : item.kind.replace("_", " ")} aside={item.level === "full" ? undefined : item.level}>
            <p className="m-0 font-semibold">{item.title}</p>
            {typeof item.data?.byline === "string" && item.data.byline && <p className="muted m-0">{item.data.byline}</p>}
            {item.text && <p className="mb-0 mt-2">{item.text}</p>}
            {typeof item.data?.body === "string" && <p className="world-body mb-0 mt-2">{item.data.body}</p>}
            {isNationKind(item.kind) && item.data && (
              <p className="mb-0 mt-2">
                {indicatorsOf(item.kind)
                  .flatMap((i) => (typeof item.data![i.key] === "number" ? [`${i.label}: ${formatIndicator(item.data![i.key], i.unit)}`] : []))
                  .join(" · ")}
              </p>
            )}
            {typeof item.data?.advisory === "string" && <p className="mb-0 mt-2">{item.data.advisory}</p>}
            {typeof item.data?.briefing === "string" && <p className="mb-0 mt-2">{item.data.briefing}</p>}
          </Paper>
        </li>
      ))}
    </ul>
  );
}
