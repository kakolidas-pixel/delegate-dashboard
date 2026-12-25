"use client";

/**
 * One live copy of the committee record per Board screen. The server is the
 * authority: this sends commands, takes back whole snapshots, and refetches when
 * the other member moves the revision on.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Command } from "@/lib/procedure/commands";
import { remainingMs, type Timer } from "@/lib/procedure/timer";
import type { Snapshot } from "@/server/proceedings";

export type LinkState = "connecting" | "open" | "lost";
type Store = {
  snapshot: Snapshot;
  link: LinkState;
  problem: string | null;
  dismiss: () => void;
  /** Resolves true once the server has applied the command. */
  send: (command: Command) => Promise<boolean>;
  serverNow: () => number;
  /** Moves whenever the server reports a change to the display or its connections, and on reconnection. */
  displayTick: number;
  /** Moves when a document is submitted, read, corrected or approved. */
  documentsTick: number;
};

const Context = createContext<Store | null>(null);
export function useProceedings() {
  const store = useContext(Context);
  if (!store) throw new Error("ProceedingsProvider is missing");
  return store;
}

export function ProceedingsProvider({ initial, children }: { initial: Snapshot; children: ReactNode }) {
  const [snapshot, setSnapshot] = useState(initial);
  const [link, setLink] = useState<LinkState>("connecting");
  const [problem, setProblem] = useState<string | null>(null);
  const [displayTick, setDisplayTick] = useState(0);
  const [documentsTick, setDocumentsTick] = useState(0);
  const latest = useRef(initial);
  const offset = useRef(0);
  const own = useRef(0);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const epoch = useRef(0);

  const take = useCallback((next: Snapshot) => {
    offset.current = next.now - Date.now();
    if (next.revision < latest.current.revision) return;
    latest.current = next;
    setSnapshot(next);
  }, []);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/eb/state", { cache: "no-store" }).catch(() => null);
    if (response?.ok) take((await response.json()) as Snapshot);
    if (response?.status === 401) location.reload();
  }, [take]);

  const send = useCallback(
    (command: Command) => {
      // The revision the member was looking at when they acted, not when the request leaves.
      const seen = latest.current.revision;
      const batch = epoch.current;
      const attempt = chain.current.then(async () => {
        // An earlier action failed: what was queued behind it was decided on a screen that no longer holds.
        if (batch !== epoch.current) return false;
        const response = await fetch("/api/eb/command", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedRevision: Math.max(seen, own.current), command }),
        }).catch(() => null);
        const body = (await response?.json().catch(() => null)) as { error?: string; snapshot?: Snapshot } | null;
        if (body?.snapshot) take(body.snapshot);
        if (response?.ok && body?.snapshot) {
          own.current = body.snapshot.revision;
          setProblem(null);
          return true;
        }
        epoch.current++;
        setProblem(body?.error ?? "The server did not answer. Check the connection before repeating the action.");
        if (!body?.snapshot) void refresh();
        return false;
      });
      chain.current = attempt.catch(() => false);
      return attempt;
    },
    [take, refresh],
  );

  useEffect(() => {
    offset.current = initial.now - Date.now();
    let socket: WebSocket | undefined;
    let retry: number | undefined;
    let silence: number | undefined;
    let stopped = false;
    let attempts = 0;

    const lost = () => {
      if (stopped) return;
      setLink("lost");
      window.clearTimeout(silence);
      window.clearTimeout(retry);
      retry = window.setTimeout(connect, Math.min(1000 * 2 ** attempts++, 10_000));
    };
    function connect() {
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      socket.onmessage = (event) => {
        attempts = 0;
        setLink("open");
        window.clearTimeout(silence);
        // The server beats every five seconds; two missed beats means the link is dead.
        silence = window.setTimeout(() => socket?.close(), 12_000);
        const message = JSON.parse(String(event.data)) as { type: string; revision?: number };
        if (message.type === "ready" || message.type === "display") setDisplayTick((n) => n + 1);
        if (message.type === "ready" || message.type === "documents") setDocumentsTick((n) => n + 1);
        // "ready" covers anything missed while disconnected.
        if (message.type === "ready" || message.type === "documents" || (message.revision ?? 0) > latest.current.revision) void refresh();
      };
      socket.onclose = lost;
    }
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      window.clearTimeout(silence);
      socket?.close();
    };
  }, [initial, refresh]);

  const serverNow = useCallback(() => Date.now() + offset.current, []);
  const dismiss = useCallback(() => setProblem(null), []);

  return <Context.Provider value={{ snapshot, link, problem, dismiss, send, serverNow, displayTick, documentsTick }}>{children}</Context.Provider>;
}

/** Remaining time on a server timer, redrawn five times a second while it runs. */
export function useRemaining(timer: Timer | null) {
  const { serverNow, snapshot } = useProceedings();
  const [now, setNow] = useState(snapshot.now);
  const running = timer?.status === "running";
  useEffect(() => {
    const tick = () => setNow(serverNow());
    const first = window.setTimeout(tick, 0);
    const every = running ? window.setInterval(tick, 200) : undefined;
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [running, serverNow, timer?.startedAt, timer?.spentMs]);
  return timer ? remainingMs(timer, Math.max(now, timer.startedAt ?? 0)) / 1000 : 0;
}

/** Lookups every screen needs. */
export function useDelegations() {
  const { snapshot } = useProceedings();
  const all = snapshot.delegations;
  const byId = new Map(all.map((d) => [d.id, d]));
  const onRoster = all.filter((d) => !d.removed);
  return {
    onRoster,
    present: onRoster.filter((d) => d.attendance === "present" || d.attendance === "present_voting"),
    name: (id: number | null) => (id === null ? "" : (byId.get(id)?.name ?? "Removed delegation")),
    byId,
  };
}
