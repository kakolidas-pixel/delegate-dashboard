/** Matching written delegation names to the roster. An unmatched name stays as written. */
import type { Party } from "./types";

export type RosterName = { id: number; code: string; name: string; fullName: string };

export const fold = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/^\s*(the\s+)?(delegation|delegate)\s+of\s+/, "")
    .replace(/^\s*the\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function matcher(roster: RosterName[]) {
  const known = new Map<string, number>();
  // Codes first, so that a delegation's own name wins over another's code.
  for (const d of roster) known.set(fold(d.code), d.id);
  for (const d of roster) for (const n of [d.name, d.fullName]) known.set(fold(n), d.id);
  return (text: string): number | null => known.get(fold(text)) ?? null;
}

/**
 * Splits a written list on commas and semicolons. "and" separates two names only
 * when the whole phrase is not itself a delegation, so names containing it survive.
 */
export function parseParties(value: string, roster: RosterName[]): Party[] {
  const match = matcher(roster);
  return value
    .split(/[,;\n]/)
    .flatMap((part) => {
      const whole = part.trim().replace(/\.$/, "").replace(/^and\s+/i, "");
      if (!whole) return [];
      if (match(whole)) return [whole];
      const halves = whole.split(/\s+(?:and|&)\s+/i);
      return halves.some((h) => match(h)) ? halves : [whole];
    })
    .map((text) => ({ text: text.trim().slice(0, 200), delegationId: match(text) }))
    .filter((p) => p.text);
}
