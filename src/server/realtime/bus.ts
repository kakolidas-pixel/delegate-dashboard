/** Same-process signals between route handlers and the WebSocket hub. */
import { EventEmitter } from "node:events";

/** A display connected now. Held in memory only; a restart starts the list again. */
export type DisplayLink = {
  id: number;
  name: string;
  connectedAt: number;
  /** Last time it answered. */
  seenAt: number;
  /** The versions it last said it was showing, as "committee.display". */
  showing: string | null;
};

const holder = globalThis as unknown as { secretariatBus?: EventEmitter; secretariatDisplays?: Map<object, DisplayLink> };
export const bus = (holder.secretariatBus ??= new EventEmitter());
export const announceRevision = (revision: number) => bus.emit("revision", revision);
export const announceDisplay = () => bus.emit("display");
export const announceDocuments = () => bus.emit("documents");

export const displayLinks = (holder.secretariatDisplays ??= new Map());
export const listDisplays = () => [...displayLinks.values()];
