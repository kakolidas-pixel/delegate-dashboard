"use client";

/** What the Publication Desk and the Event Scheduler share. */
import { useCallback, useEffect, useState } from "react";
import type { PublicationCommand } from "@/lib/crisis/publication";
import type { Desk } from "@/server/crisis/publication";
import { simulationLabel } from "../shared";

export const URL_ = "/api/eb/crisis/publications";
const POLL_MS = 5000;

export type Run = (command: PublicationCommand | Record<string, unknown>) => Promise<{ packageId?: string } | null>;

export function useDesk(initial: Desk | null) {
  const [desk, setDesk] = useState(initial);
  const [error, setError] = useState("");
  const [lost, setLost] = useState(false);
  const refresh = useCallback(async () => {
    const response = await fetch(URL_, { cache: "no-store" }).catch(() => null);
    setLost(!response?.ok);
    if (response?.ok) setDesk((await response.json()) as Desk | null);
  }, []);
  useEffect(() => {
    const every = window.setInterval(() => document.visibilityState === "visible" && void refresh(), POLL_MS);
    return () => window.clearInterval(every);
  }, [refresh]);

  const run: Run = async (command) => {
    const response = await fetch(URL_, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { desk?: Desk; error?: string; packageId?: string } | null;
    if (!response?.ok || !body?.desk) {
      setError(body?.error ?? "Not connected. Nothing may have been done.");
      await refresh();
      return null;
    }
    setError("");
    setDesk(body.desk);
    return body;
  };
  return { desk, run, error, lost };
}

const conference = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
export const conferenceLabel = (time: number) => conference.format(time);
export const timeLabel = (trigger: string, at: number) => (trigger === "simulation_time" ? `${simulationLabel(at)} (simulation)` : `${conferenceLabel(at)} (conference)`);

/** For a datetime-local box: simulation time is read as UTC, conference time as this device's. */
export function toBox(trigger: string, at: number | null) {
  if (at === null) return "";
  const shift = trigger === "simulation_time" ? 0 : new Date(at).getTimezoneOffset() * 60_000;
  return new Date(at - shift).toISOString().slice(0, 16);
}
export function fromBox(trigger: string, value: string): number | null {
  const at = Date.parse(trigger === "simulation_time" ? `${value}Z` : value);
  return Number.isNaN(at) ? null : at;
}
/** The next midnight on the clock concerned. */
export function nextMidnight(trigger: string, desk: Desk) {
  if (trigger === "simulation_time") return (Math.floor(desk.simulation.time / 86_400_000) + 1) * 86_400_000;
  return new Date().setHours(24, 0, 0, 0);
}

/** Publishing and approving both ask the chair to read the warnings first. */
export const confirmed = (action: string, warnings: string[]) => window.confirm([action, ...warnings.map((w) => `• ${w}`)].join("\n\n"));
