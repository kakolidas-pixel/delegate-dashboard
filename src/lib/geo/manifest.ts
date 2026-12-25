/** What `npm run geo:build` leaves for the browser. */
import { z } from "zod";

const file = z.object({ file: z.string().regex(/^[a-z0-9-]+\.[0-9a-f]{12}\.(pmtiles|json)$/), bytes: z.number().int() });
const tiles = file.extend({ maxZoom: z.number().int().min(0).max(20) });
export const Manifest = z.object({
  version: z.literal(1),
  base: tiles,
  terrain: tiles.nullable(),
  search: file,
  /** Optional imagery the operator has placed there. Not downloaded by the application. */
  satellite: tiles.extend({ attribution: z.string().max(300) }).nullish(),
});
export type Manifest = z.output<typeof Manifest>;

export const Place = z.object({
  n: z.string(),
  k: z.enum(["country", "subdivision", "place", "lake", "river", "sea", "region", "object"]),
  c: z.string(),
  p: z.tuple([z.number(), z.number()]),
  z: z.number(),
});
export type Place = z.output<typeof Place>;
