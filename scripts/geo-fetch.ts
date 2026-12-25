/** Downloads the source datasets. Needs the internet once; nothing at run time does. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { NATURAL_EARTH, NATURAL_EARTH_URL, SOURCE_DIR, TERRAIN_MAX_ZOOM, TERRAIN_URL } from "./geo/sources";

async function fetchTo(url: string, path: string): Promise<void> {
  if (existsSync(path)) return;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { "user-agent": "secretariat-geo-fetch" } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      mkdirSync(dirname(path), { recursive: true });
      // Written aside first, so that an interrupted run leaves no half file behind.
      writeFileSync(`${path}.part`, Buffer.from(await response.arrayBuffer()));
      renameSync(`${path}.part`, path);
      return;
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not download ${url}: ${(error as Error).message}`);
    }
  }
}

const checksums: Record<string, string> = {};
for (const name of NATURAL_EARTH) {
  const path = join(SOURCE_DIR, `${name}.geojson`);
  await fetchTo(`${NATURAL_EARTH_URL}/${name}.geojson`, path);
  checksums[`${name}.geojson`] = createHash("sha256").update(readFileSync(path)).digest("hex");
  console.log(name);
}

const tiles: string[] = [];
for (let z = 0; z <= TERRAIN_MAX_ZOOM; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) tiles.push(`${z}/${x}/${y}`);
let next = 0;
let done = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < tiles.length) {
      const tile = tiles[next++]!;
      await fetchTo(`${TERRAIN_URL}/${tile}.png`, join(SOURCE_DIR, "terrain", `${tile}.png`));
      if (++done % 200 === 0) console.log(`terrain ${done}/${tiles.length}`);
    }
  }),
);
writeFileSync(join(SOURCE_DIR, "checksums.json"), JSON.stringify(checksums, null, 2));
console.log(`Done: ${NATURAL_EARTH.length} datasets and ${tiles.length} terrain tiles in ${SOURCE_DIR}`);
