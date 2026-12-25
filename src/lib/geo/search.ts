/** Search over the local gazetteer and whatever this viewer has been given. Runs on the device. */
import type { Place } from "./manifest";

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
const ORDER: Record<Place["k"], number> = { object: 0, country: 1, place: 2, subdivision: 3, sea: 4, region: 5, lake: 6, river: 7 };

export function searchPlaces(places: readonly Place[], query: string, limit = 12): Place[] {
  const q = fold(query);
  if (q.length < 2) return [];
  const found: { place: Place; score: number }[] = [];
  for (const place of places) {
    const name = fold(place.n);
    const at = name.indexOf(q);
    if (at < 0) continue;
    // Whole name, then start of name, then start of a word, then anywhere.
    const score = name === q ? 0 : at === 0 ? 1 : name[at - 1] === " " || name[at - 1] === "-" ? 2 : 3;
    found.push({ place, score });
  }
  return found
    .sort((a, b) => a.score - b.score || ORDER[a.place.k] - ORDER[b.place.k] || a.place.n.localeCompare(b.place.n, "en"))
    .slice(0, limit)
    .map((f) => f.place);
}
