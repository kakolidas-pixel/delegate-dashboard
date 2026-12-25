"use client";

/** The projector. It is sent public information only and keeps nothing of its own. */
import { useEffect, useState } from "react";
import type { SituationFeed } from "@/lib/crisis/broadcast";
import { connectFeed } from "@/lib/crisis/feed-link";
import type { Prefs } from "@/lib/geo/prefs";
import { Stage } from "./stage/Stage";

export function SituationRoom({ initial, quality }: { initial: SituationFeed; quality?: Prefs["quality"] }) {
  const [feed, setFeed] = useState(initial);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    const link = connectFeed<SituationFeed>({
      load: async () => {
        const response = await fetch("/api/display/crisis", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
        return { status: response.status, body: response.ok ? ((await response.json()) as SituationFeed) : undefined };
      },
      open: () => new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/display`) as unknown as ReturnType<Parameters<typeof connectFeed>[0]["open"]>,
      onFeed: (next) => {
        if (!next.blank && next.status === "none") return location.replace("/display");
        setFeed(next);
      },
      onLost: setLost,
      onUnpaired: () => location.reload(),
    });
    // A tablet returning from sleep asks at once.
    const wake = () => document.visibilityState === "visible" && void link.refresh();
    document.addEventListener("visibilitychange", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      link.stop();
    };
  }, []);

  return (
    <div className="sr-wall">
      <Stage feed={feed} quality={quality} />
      {lost && !feed.blank && (
        <p className="sr-lost" role="status">
          Reconnecting. This screen may be out of date.
        </p>
      )}
    </div>
  );
}
