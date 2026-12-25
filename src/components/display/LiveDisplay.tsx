"use client";

/**
 * The wall. It holds no state of its own: it connects, fetches the current
 * programme, and fetches again whenever the server says something changed or the
 * link comes back. While disconnected it keeps the last scene and says so.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Programme } from "@/lib/display/scenes";
import { SceneView } from "./SceneView";

const older = (a: Programme, b: Programme) => a.committeeRevision < b.committeeRevision || a.displayRevision < b.displayRevision;

export function LiveDisplay({ initial }: { initial: Programme }) {
  const [programme, setProgramme] = useState(initial);
  const [offset, setOffset] = useState(0);
  const [lost, setLost] = useState(false);
  const latest = useRef(initial);
  const socket = useRef<WebSocket>(undefined);

  const report = useCallback(() => {
    const { committeeRevision, displayRevision } = latest.current;
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: "shown", version: `${committeeRevision}.${displayRevision}` }));
  }, []);

  useEffect(() => {
    let retry: number | undefined;
    let silence: number | undefined;
    let again: number | undefined;
    let stopped = false;
    let attempts = 0;
    setTimeout(() => setOffset(initial.now - Date.now()), 0);

    async function refresh() {
      window.clearTimeout(again);
      const sent = Date.now();
      const response = await fetch("/api/display/state", { cache: "no-store" }).catch(() => null);
      if (stopped) return;
      if (response?.status === 401) return location.reload();
      if (!response?.ok) {
        again = window.setTimeout(refresh, 2000);
        return;
      }
      const next = (await response.json()) as Programme;
      if (older(next, latest.current)) return;
      latest.current = next;
      // The server stamped its time half a round trip ago.
      setOffset(next.now - (sent + Date.now()) / 2);
      setProgramme(next);
      report();
    }

    const dropped = () => {
      if (stopped) return;
      setLost(true);
      window.clearTimeout(silence);
      window.clearTimeout(retry);
      retry = window.setTimeout(connect, Math.min(1000 * 2 ** attempts++, 8000));
    };
    function connect() {
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/display`);
      socket.current = ws;
      ws.onmessage = (event) => {
        attempts = 0;
        setLost(false);
        window.clearTimeout(silence);
        silence = window.setTimeout(() => ws.close(), 12_000);
        const { type } = JSON.parse(String(event.data)) as { type: string };
        // "ready" covers anything missed while disconnected, including a server restart.
        if (type === "ready" || type === "changed") void refresh();
      };
      ws.onclose = (event) => {
        // The pairing was revoked: fall back to the pairing screen.
        if (event.code === 4001) location.reload();
        else dropped();
      };
    }
    connect();
    // A tablet returning from sleep reconnects at once.
    const wake = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", wake);
      window.clearTimeout(retry);
      window.clearTimeout(silence);
      window.clearTimeout(again);
      socket.current?.close();
    };
  }, [initial, report]);

  return (
    <>
      <SceneView scene={programme.scene} offset={offset} label="Chamber Display" main />
      {lost && programme.scene.content.kind !== "blank" && (
        <p className="wl-lost" role="status">
          Reconnecting. This screen may be out of date.
        </p>
      )}
    </>
  );
}
