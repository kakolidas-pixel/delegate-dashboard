"use client";

/** Lets the Directorate add its sentences to the Board's command line while it is open. */
import { useSyncExternalStore } from "react";
import type { Spoken } from "../../proceedings/useCommands";

const NONE: Spoken[] = [];
let commands = NONE;
const listeners = new Set<() => void>();

export function offerCommands(next: Spoken[]) {
  commands = next;
  listeners.forEach((l) => l());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useOfferedCommands = () => useSyncExternalStore(subscribe, () => commands, () => NONE);
