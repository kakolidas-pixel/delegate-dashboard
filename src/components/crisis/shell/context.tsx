"use client";

/** What the Directorate's frame lends to the workspaces inside it. */
import { createContext, useContext, useEffect } from "react";
import type { Target } from "@/lib/crisis/directorate";
import type { Item } from "@/lib/crisis/views";
import type { DirectorateStatus } from "@/server/crisis/directorate";
import { MapView } from "../../map/MapView";

export type Shown = { items: Item[]; label: string };
export type Directorate = {
  status: DirectorateStatus;
  inspect: (target: Target) => void;
  refresh: () => Promise<void>;
};
export const DirectorateContext = createContext<Directorate | null>(null);
export function useDirectorate() {
  const value = useContext(DirectorateContext);
  if (!value) throw new Error("The Directorate frame is missing");
  return value;
}

/** Null when there is no central map beside the workspace. */
export const CentralMapContext = createContext<((shown: Shown | null) => void) | null>(null);

/** A workspace's map. Beside the central one it lends it what to show, rather than drawing a second. */
export function WorkspaceMap({ items, label }: Shown) {
  const lend = useContext(CentralMapContext);
  const signature = JSON.stringify(items);
  useEffect(() => {
    if (!lend) return;
    lend({ items: JSON.parse(signature) as Item[], label });
    return () => lend(null);
  }, [lend, signature, label]);
  if (lend) return <p className="muted m-0">The central map is showing {label}.</p>;
  return <MapView surface="board" items={items} />;
}
