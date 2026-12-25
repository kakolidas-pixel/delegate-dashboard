/** Turns the downloaded sources into the files the browsers read. Runs offline. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GeoJSONVT } from "@maplibre/geojson-vt";
import { fromGeojsonVt } from "@maplibre/vt-pbf";
import type { Manifest, Place } from "../src/lib/geo/manifest";
import { labelPoint } from "./geo/labels";
import { PMTilesWriter } from "./geo/pmtiles-writer";
import { NATURAL_EARTH_VERSION, OUTPUT_DIR, SOURCE_DIR, TERRAIN_MAX_ZOOM } from "./geo/sources";

const MAX_ZOOM = 7;
type Props = Record<string, string | number>;
type Feature = { type: "Feature"; geometry: { type: string; coordinates: unknown }; properties: Props };

/** Reads one dataset, with property names lower-cased: they differ in case from file to file. */
function read(name: string): { geometry: Feature["geometry"]; p: Record<string, unknown> }[] {
  const path = join(SOURCE_DIR, `${name}.geojson`);
  if (!existsSync(path)) throw new Error(`${path} is missing. Run npm run geo:fetch first.`);
  const data = JSON.parse(readFileSync(path, "utf8")) as { features: { geometry: Feature["geometry"] | null; properties: Record<string, unknown> }[] };
  return data.features.flatMap((f) => (f.geometry ? [{ geometry: f.geometry, p: Object.fromEntries(Object.entries(f.properties).map(([k, v]) => [k.toLowerCase(), v])) }] : []));
}

const text = (v: unknown) => (typeof v === "string" ? v.replace(/\0/g, "").trim() : "");
const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const feature = (geometry: Feature["geometry"], properties: Props): Feature => ({ type: "Feature", geometry, properties });
const point = (coordinates: [number, number], properties: Props) => feature({ type: "Point", coordinates }, properties);

const search: Place[] = [];
const index = (name: string, kind: Place["k"], where: [number, number] | null, zoom: number, country = "") => {
  if (name && where) search.push({ n: name, k: kind, c: country, p: [Number(where[0].toFixed(3)), Number(where[1].toFixed(3))], z: zoom });
};

function land(name: string) {
  return read(name).map((f) => feature(f.geometry, {}));
}

function countries(name: string, indexed: boolean) {
  const labels: Feature[] = [];
  const areas = read(name).map(({ geometry, p }) => {
    const title = text(p.name_en) || text(p.admin);
    const at: [number, number] | null = typeof p.label_x === "number" && typeof p.label_y === "number" ? [p.label_x, p.label_y] : labelPoint(geometry);
    const rank = num(p.labelrank, 5);
    const properties = { name: title, kind: "Country", color: num(p.mapcolor9, 1), population: num(p.pop_est), continent: text(p.continent), sovereign: text(p.sovereignt) };
    if (at) labels.push(point(at, { ...properties, rank, minz: Math.max(0, Math.floor(num(p.min_label, 2)) - 1) }));
    if (indexed) index(title, "country", at, Math.min(6, Math.max(3, rank)));
    return feature(geometry, properties);
  });
  return { areas, labels };
}

function admin1() {
  const labels: Feature[] = [];
  const areas = read("ne_10m_admin_1_states_provinces").map(({ geometry, p }) => {
    const name = text(p.name_en) || text(p.name);
    const country = text(p.admin);
    const properties = { name, kind: text(p.type_en) || "Subdivision", country };
    const at: [number, number] | null = typeof p.longitude === "number" && typeof p.latitude === "number" ? [p.longitude, p.latitude] : labelPoint(geometry);
    if (name && at) labels.push(point(at, { ...properties, minz: Math.max(4, Math.floor(num(p.min_label, 6)) - 1) }));
    index(name, "subdivision", at, 6, country);
    return feature(geometry, properties);
  });
  return { areas, labels };
}

const places = () =>
  read("ne_10m_populated_places").map(({ geometry, p }) => {
    const name = text(p.name_en) || text(p.name);
    const country = text(p.adm0name);
    const rank = num(p.scalerank, 8);
    const capital = num(p.adm0cap) === 1;
    const at = geometry.coordinates as [number, number];
    index(name, "place", at, rank <= 2 ? 7 : 9, country);
    return feature(geometry, { name, kind: capital ? "Capital" : "Settlement", country, population: num(p.pop_max), rank, capital: capital ? 1 : 0, minz: Math.min(MAX_ZOOM, Math.max(2, Math.floor(num(p.min_zoom, 7)) - 1)) });
  });

/** Lakes and rivers: drawn and, where named, searchable. */
function water(name: string, kind: "lake" | "river") {
  const seen = new Set<string>();
  return read(name).map(({ geometry, p }) => {
    const title = text(p.name_en) || text(p.name);
    if (title && !seen.has(title)) {
      seen.add(title);
      const at = geometry.type === "LineString" ? (geometry.coordinates as [number, number][])[0]! : geometry.type === "MultiLineString" ? (geometry.coordinates as [number, number][][])[0]![0]! : labelPoint(geometry);
      index(title, kind, at, 6);
    }
    return feature(geometry, { name: title, kind: kind === "lake" ? "Lake" : "River", minz: Math.min(MAX_ZOOM, Math.floor(num(p.min_zoom, 3))) });
  });
}

/** Named seas, ranges and deserts: a name at a point, not an area. */
function named(name: string, kind: "sea" | "region") {
  return read(name).flatMap(({ geometry, p }) => {
    const title = text(p.name_en) || text(p.name);
    const at = labelPoint(geometry);
    if (!title || !at) return [];
    const rank = num(p.scalerank, 4);
    index(title, kind, at, Math.max(2, Math.min(6, rank + 2)));
    return [point(at, { name: title, kind: text(p.featurecla) || kind, minz: Math.min(MAX_ZOOM, Math.max(1, Math.floor(num(p.min_label, rank + 1)) - 1)) })];
  });
}

const boundaries = () =>
  read("ne_10m_admin_0_boundary_lines_land").map(({ geometry, p }) =>
    feature(geometry, { disputed: /disput|line of control|indefinite|claim|unrecogni|breakaway/i.test(`${String(p.featurecla)} ${String(p.type ?? "")}`) ? 1 : 0, minz: Math.min(MAX_ZOOM, Math.floor(num(p.min_zoom))) }),
  );
const maritime = () => read("ne_10m_admin_0_boundary_lines_maritime_indicator").map(({ geometry }) => feature(geometry, { minz: 2 }));

mkdirSync(OUTPUT_DIR, { recursive: true });

const coarse = countries("ne_50m_admin_0_countries", false);
const fine = countries("ne_10m_admin_0_countries", true);
const provinces = admin1();
const layers: { name: string; features: Feature[]; zooms: [number, number] }[] = [
  { name: "land", features: land("ne_50m_land"), zooms: [0, 2] },
  { name: "land", features: land("ne_10m_land"), zooms: [3, MAX_ZOOM] },
  { name: "countries", features: coarse.areas, zooms: [0, 2] },
  { name: "countries", features: fine.areas, zooms: [3, MAX_ZOOM] },
  { name: "country_labels", features: fine.labels, zooms: [0, MAX_ZOOM] },
  { name: "boundaries", features: boundaries(), zooms: [0, MAX_ZOOM] },
  { name: "maritime", features: maritime(), zooms: [2, MAX_ZOOM] },
  { name: "admin1", features: provinces.areas, zooms: [4, MAX_ZOOM] },
  { name: "admin1_labels", features: provinces.labels, zooms: [4, MAX_ZOOM] },
  { name: "places", features: places(), zooms: [2, MAX_ZOOM] },
  { name: "lakes", features: water("ne_10m_lakes", "lake"), zooms: [1, MAX_ZOOM] },
  { name: "rivers", features: water("ne_10m_rivers_lake_centerlines", "river"), zooms: [3, MAX_ZOOM] },
  { name: "seas", features: named("ne_10m_geography_marine_polys", "sea"), zooms: [1, MAX_ZOOM] },
  { name: "regions", features: named("ne_10m_geography_regions_polys", "region"), zooms: [2, MAX_ZOOM] },
];

const indexes = layers.map((l) => ({
  ...l,
  tiles: new GeoJSONVT({ type: "FeatureCollection", features: l.features } as never, { maxZoom: MAX_ZOOM, tolerance: 3, extent: 4096, buffer: 64 }),
}));

const vector = new PMTilesWriter();
let count = 0;
function visit(z: number, x: number, y: number) {
  const tile: Record<string, never> = {};
  // A tile with nothing in it at all has no children worth visiting.
  let occupied = false;
  for (const layer of indexes) {
    const [from, to] = layer.zooms;
    if (z > to) continue;
    const found = layer.tiles.getTile(z, x, y);
    if (!found?.features.length) continue;
    occupied = true;
    if (z < from) continue;
    const features = found.features.filter((f) => Number((f.tags as Props | null)?.minz ?? 0) <= z);
    if (features.length) tile[layer.name] = { ...found, features } as never;
  }
  if (Object.keys(tile).length) {
    vector.add(z, x, y, fromGeojsonVt(tile, { version: 2, extent: 4096 }), true);
    if (++count % 2000 === 0) console.log(`${count} vector tiles`);
  }
  if (occupied && z < MAX_ZOOM) for (let i = 0; i < 4; i++) visit(z + 1, x * 2 + (i % 2), y * 2 + Math.floor(i / 2));
}
visit(0, 0, 0);

/** Named after its content, so that a browser may keep it for ever and still never see a stale map. */
function publish(stem: string, extension: string, data: Buffer | string): { file: string; bytes: number } {
  const file = `${stem}.${createHash("sha256").update(data).digest("hex").slice(0, 12)}.${extension}`;
  for (const old of readdirSync(OUTPUT_DIR)) if (old !== file && new RegExp(`^${stem}\\.[0-9a-f]{12}\\.${extension}$`).test(old)) rmSync(join(OUTPUT_DIR, old));
  writeFileSync(join(OUTPUT_DIR, file), data);
  return { file, bytes: Buffer.byteLength(data) };
}

const base = publish("base", "pmtiles", vector.finish({ type: "mvt", minZoom: 0, maxZoom: MAX_ZOOM, metadata: { source: `Natural Earth ${NATURAL_EARTH_VERSION}` } }));

let terrain: Manifest["terrain"] = null;
if (existsSync(join(SOURCE_DIR, "terrain"))) {
  const raster = new PMTilesWriter();
  for (let z = 0; z <= TERRAIN_MAX_ZOOM; z++)
    for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) raster.add(z, x, y, readFileSync(join(SOURCE_DIR, "terrain", `${z}/${x}/${y}.png`)), false);
  terrain = { ...publish("terrain", "pmtiles", raster.finish({ type: "png", minZoom: 0, maxZoom: TERRAIN_MAX_ZOOM, metadata: { source: "AWS Terrain Tiles" } })), maxZoom: TERRAIN_MAX_ZOOM };
}

search.sort((a, b) => a.n.localeCompare(b.n, "en"));
const places_ = publish("search", "json", JSON.stringify(search));

const manifest: Manifest = { version: 1, base: { ...base, maxZoom: MAX_ZOOM }, terrain, search: places_ };
writeFileSync(join(OUTPUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`${count} vector tiles; ${search.length} searchable places`);
console.log(manifest);
