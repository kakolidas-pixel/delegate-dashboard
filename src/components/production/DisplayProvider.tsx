"use client";

/**
 * The Board's view of the wall: what the server is sending displays, how it is
 * set, and which screens are connected. Previews are not here on purpose: they
 * are built in the browser and never leave it until taken.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Programme } from "@/lib/display/scenes";
import type { DisplayCommand, DisplayState } from "@/server/display";
import type { DisplayLink } from "@/server/realtime/bus";
import { useProceedings } from "../proceedings/Provider";
import type { Spoken } from "../proceedings/useCommands";

export type DisplayStatus = { now: number; state: DisplayState & { revision: number }; displays: DisplayLink[]; portalUrl: string | null };
type Without<T> = T extends unknown ? Omit<T, "expectedRevision"> : never;
/** Commands that are never refused as stale. */
const UNREVISED = new Set(["blank", "view", "highlight"]);

type Store = {
  status: DisplayStatus | null;
  programme: Programme | null;
  problem: string | null;
  run: (command: Without<DisplayCommand>) => Promise<boolean>;
};

const Context = createContext<Store | null>(null);
export function useDisplay() {
  const store = useContext(Context);
  if (!store) throw new Error("DisplayProvider is missing");
  return store;
}

export function DisplayProvider({ children }: { children: ReactNode }) {
  const { snapshot, displayTick, documentsTick } = useProceedings();
  const [status, setStatus] = useState<DisplayStatus | null>(null);
  const [programme, setProgramme] = useState<Programme | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const seen = useRef(0);

  const takeStatus = useCallback((next: DisplayStatus) => {
    seen.current = Math.max(seen.current, next.state.revision);
    setStatus((old) => (old && next.state.revision < old.state.revision ? old : next));
  }, []);

  const refresh = useCallback(async () => {
    const get = async <T,>(url: string) => {
      const response = await fetch(url, { cache: "no-store" }).catch(() => null);
      return response?.ok ? ((await response.json()) as T) : null;
    };
    const [nextStatus, nextProgramme] = await Promise.all([get<DisplayStatus>("/api/eb/display"), get<Programme>("/api/display/state")]);
    if (nextStatus) takeStatus(nextStatus);
    if (nextProgramme)
      setProgramme((old) =>
        old && (nextProgramme.committeeRevision < old.committeeRevision || nextProgramme.displayRevision < old.displayRevision) ? old : nextProgramme,
      );
  }, [takeStatus]);

  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(id);
  }, [refresh, displayTick, documentsTick, snapshot.revision]);

  // One at a time, so that a command never overtakes this screen's own scroll updates and arrives stale.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const post = useCallback(
    async (command: Without<DisplayCommand>) => {
      const response = await fetch("/api/eb/display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(UNREVISED.has(command.type) ? command : { ...command, expectedRevision: seen.current }),
      }).catch(() => null);
      const body = (await response?.json().catch(() => null)) as (DisplayStatus & { error?: string }) | null;
      if (body?.state) takeStatus(body);
      setProblem(response?.ok ? null : (body?.error ?? "The server did not answer. The display has not changed."));
      void refresh();
      return !!response?.ok;
    },
    [refresh, takeStatus],
  );
  const run = useCallback(
    (command: Without<DisplayCommand>) => {
      // Blanking never waits.
      if (command.type === "blank") return post(command);
      const attempt = queue.current.then(() => post(command));
      queue.current = attempt.catch(() => false);
      return attempt;
    },
    [post],
  );

  return <Context.Provider value={{ status, programme, problem, run }}>{children}</Context.Provider>;
}

/** What the Chair can say about the wall, from anywhere in the console. */
export function useDisplayCommands(): Spoken[] {
  const { status, run } = useDisplay();
  if (!status) return [];
  const { blank, manual } = status.state;
  return [
    blank
      ? { text: "restores the display", run: () => void run({ type: "restore" }) }
      : { text: "blanks the display", run: () => void run({ type: "blank" }) },
    manual
      ? { text: "returns the display to automatic", run: () => void run({ type: "auto" }) }
      : { text: "returns the display to automatic", reason: "The display is already automatic." },
  ];
}
