/**
 * Documents on the map. Everything is worked out from what this viewer was sent,
 * so a document or a place they were not given cannot appear here.
 */
import type { Item } from "../crisis/views";

const DOCUMENT_KINDS: readonly Item["kind"][] = ["publication", "intelligence", "diplomatic", "development"];
export const isDocument = (item: Item) => DOCUMENT_KINDS.includes(item.kind);

const listed = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
export const placesOf = (item: Item) => listed(item.data?.locationIds);
export const dateOf = (item: Item): number | null => {
  const at = item.data?.datedAt ?? item.data?.reportedAt;
  return typeof at === "number" ? at : null;
};
export const wordsOf = (item: Item): string => {
  const words = item.text ?? item.data?.body ?? item.data?.note;
  return typeof words === "string" ? words : "";
};

/** Oldest first; undated after dated. */
export const chronological = (items: Item[]) =>
  [...items].sort((a, b) => (dateOf(a) ?? Infinity) - (dateOf(b) ?? Infinity) || a.title.localeCompare(b.title));

/** The documents to offer for what is under one pin: those on it and those about the places on it. */
export function documentsAt(items: Item[], ids: string[]): Item[] {
  const here = new Set(ids);
  return chronological(items.filter((i) => isDocument(i) && (here.has(i.id) || placesOf(i).some((p) => here.has(p)))));
}

/** Named by this one, or naming it. */
export function relatedTo(items: Item[], item: Item): Item[] {
  const named = new Set(listed(item.data?.relatedIds));
  return chronological(items.filter((i) => i.id !== item.id && (named.has(i.id) || listed(i.data?.relatedIds).includes(item.id))));
}
