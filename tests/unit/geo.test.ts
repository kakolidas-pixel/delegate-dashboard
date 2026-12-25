import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { PMTiles } from "pmtiles";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { labelPoint } from "../../scripts/geo/labels";
import { PMTilesWriter } from "../../scripts/geo/pmtiles-writer";
import type { Item } from "../../src/lib/crisis/views";
import type { Manifest } from "../../src/lib/geo/manifest";
import { boundsOf, overlayFeatures, stackPins } from "../../src/lib/geo/overlays";
import { defaultPrefs, loadPrefs, resolveQuality, savePrefs } from "../../src/lib/geo/prefs";
import { searchPlaces } from "../../src/lib/geo/search";
import { buildStyle, type StyleInput } from "../../src/lib/geo/style";
import { THEME_IDS } from "../../src/lib/geo/themes";
import { parseRange, serveGeo } from "../../src/server/geo/assets";
import { isPublicRequestAllowed } from "../../src/server/ingress";

const manifest: Manifest = {
  version: 1,
  base: { file: "base.000000000000.pmtiles", bytes: 1, maxZoom: 7 },
  terrain: { file: "terrain.000000000000.pmtiles", bytes: 1, maxZoom: 5 },
  search: { file: "search.000000000000.json", bytes: 1 },
};
const style = (patch: Partial<StyleInput> = {}) =>
  buildStyle({ manifest, origin: "http://localhost", theme: "political", globe: false, quality: "standard", hidden: [], overlays: [], ...patch });
const layerIds = (patch: Partial<StyleInput> = {}) => style(patch).layers.map((l) => l.id);

describe("map styles", () => {
  it("are valid MapLibre styles in every appearance, quality and projection", () => {
    for (const theme of THEME_IDS)
      for (const quality of ["low", "standard", "cinematic"] as const)
        for (const globe of [false, true]) expect(validateStyleMin(style({ theme, quality, globe })), `${theme} ${quality} ${globe}`).toEqual([]);
  });

  it("ask no one but this server for anything, and need no glyph or sprite files", () => {
    const text = JSON.stringify(style({ theme: "terrain" }));
    expect(text.match(/https?:\/\/[a-z.]+/g)?.every((u) => u === "http://localhost")).toBe(true);
    expect(style().glyphs).toBeUndefined();
    expect(style().sprite).toBeUndefined();
  });

  it("drop shading and the globe at low quality, and survive a missing terrain file", () => {
    expect(layerIds({ theme: "terrain" })).toEqual(expect.arrayContaining(["relief", "hillshade"]));
    expect(layerIds({ theme: "terrain", quality: "low" })).not.toContain("hillshade");
    expect(style({ globe: true, quality: "low" }).projection).toEqual({ type: "mercator" });
    expect(style({ globe: true }).projection).toEqual({ type: "globe" });
    const flat = style({ theme: "terrain", manifest: { ...manifest, terrain: null } });
    expect(flat.sources.terrain).toBeUndefined();
    expect(flat.layers.map((l) => l.id)).not.toContain("relief");
  });

  it("offer imagery only when the operator has supplied it", () => {
    expect(style({ theme: "satellite" }).sources.satellite).toBeUndefined();
    const supplied = { ...manifest, satellite: { file: "satellite.000000000000.pmtiles", bytes: 1, maxZoom: 6, attribution: "Test" } };
    expect(layerIds({ theme: "satellite", manifest: supplied })).toContain("imagery");
  });

  it("switch geography groups off independently", () => {
    expect(layerIds({ hidden: ["borders"] })).not.toEqual(expect.arrayContaining(["borders"]));
    expect(layerIds({ hidden: ["borders"] })).toContain("settlement-dots");
    expect(layerIds({ hidden: ["settlements"] })).not.toContain("settlement-dots");
  });
});

const item = (id: string, patch: Partial<Item>): Item => ({ id, kind: "geo_feature", level: "full", title: id, ...patch });
const point = (lng: number, lat: number) => ({ type: "Point" as const, coordinates: [lng, lat] as [number, number] });

describe("scenario overlays", () => {
  it("draw shapes, pin items to places the viewer has, and leave the rest off", () => {
    const features = overlayFeatures([
      item("place", { data: { geometry: point(1, 2), layer: "space", level: "local" } }),
      item("report", { kind: "intelligence", data: { locationIds: ["place"] } }),
      item("unplaced", { kind: "publication", data: {} }),
      item("elsewhere", { kind: "formation", data: { locationId: "never-sent" } }),
    ]);
    expect(features.map((f) => [f.properties.id, f.properties.layer, f.geometry.coordinates])).toEqual([
      ["place", "space", [1, 2]],
      ["report", "intelligence", [1, 2]],
    ]);
  });

  it("stack everything at one position into one pin, led by the place itself", () => {
    const pins = stackPins(overlayFeatures([item("report", { kind: "intelligence", data: { locationIds: ["place"] } }), item("place", { data: { geometry: point(1, 2) } })]));
    expect(pins.map((p) => [p.properties.title, p.properties.ids])).toEqual([["place (+1)", "report,place"]]);
  });

  it("use only the shown shape for a partial disclosure", () => {
    const [feature] = overlayFeatures([item("x", { level: "approximate", geometry: point(5, 5) })]);
    expect(feature!.properties).toMatchObject({ level: "approximate", layer: "released", region: 0 });
    expect(overlayFeatures([item("y", { level: "headline" })])).toEqual([]);
  });

  it("can be switched off a layer at a time without touching the geography", () => {
    const overlays = overlayFeatures([item("a", { data: { geometry: point(0, 0), layer: "military" } }), item("b", { data: { geometry: point(1, 1), layer: "economic" } })]);
    const data = (hidden: string[]) => (style({ overlays, hidden }).sources.overlay as { data: { features: unknown[] } }).data.features;
    expect(data([])).toHaveLength(2);
    expect(data(["military"])).toHaveLength(1);
    expect(boundsOf(overlays)).toEqual([[0, 0], [1, 1]]);
    expect(boundsOf([])).toBeNull();
  });
});

describe("what a device remembers", () => {
  const store = () => {
    const values = new Map<string, string>();
    return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) };
  };

  it("keeps preferences per screen, and ignores anything unreadable", () => {
    const s = store();
    savePrefs("board", { ...defaultPrefs("board"), theme: "maritime", hidden: ["names"] }, s);
    expect(loadPrefs("board", s).theme).toBe("maritime");
    expect(loadPrefs("delegate", s)).toEqual(defaultPrefs("delegate"));
    expect(loadPrefs("projector", s).theme).toBe("situation");
    s.setItem("secretariat.map.board", '{"theme":"nonsense"}');
    expect(loadPrefs("board", s)).toEqual(defaultPrefs("board"));
    expect(loadPrefs("board", undefined)).toEqual(defaultPrefs("board"));
    const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    expect(() => savePrefs("board", defaultPrefs("board"), full)).not.toThrow();
  });

  it("lowers quality on modest devices unless told otherwise", () => {
    expect(resolveQuality("auto", {})).toBe("standard");
    expect(resolveQuality("auto", { memory: 2 })).toBe("low");
    expect(resolveQuality("auto", { saveData: true })).toBe("low");
    expect(resolveQuality("standard", { memory: 1 })).toBe("standard");
  });
});

it("searches by name, ignoring accents, best matches first", () => {
  const place = (n: string, k: "country" | "place") => ({ n, k, c: "", p: [0, 0] as [number, number], z: 5 });
  const places = [place("Nova Parisia", "place"), place("Paris", "place"), place("São Tomé", "country"), place("Comparison", "place")];
  expect(searchPlaces(places, "paris").map((p) => p.n)).toEqual(["Paris", "Nova Parisia", "Comparison"]);
  expect(searchPlaces(places, "sao tome").map((p) => p.n)).toEqual(["São Tomé"]);
  expect(searchPlaces(places, "p")).toEqual([]);
});

it("places a label in the largest part of an area", () => {
  const square = (x: number, size: number) => [[[x, 0], [x + size, 0], [x + size, size], [x, size], [x, 0]]];
  expect(labelPoint({ type: "MultiPolygon", coordinates: [square(0, 1), square(10, 4)] })).toEqual([12, 2]);
});

it("writes archives the PMTiles reader can read, including ones needing leaf directories", async () => {
  const writer = new PMTilesWriter();
  const zoom = 8;
  // Unpredictable lengths, so that the compressed root directory cannot hold every entry.
  let seed = 1;
  const body = new Map<string, Buffer>();
  for (let x = 0; x < 256; x++)
    for (let y = 0; y < 128; y++) {
      seed = (seed * 48271) % 2147483647;
      const tile = Buffer.from("t".repeat(seed % 97) + `${x}/${y}`);
      body.set(`${x}/${y}`, tile);
      writer.add(zoom, x, y, tile, false);
    }
  writer.add(0, 0, 0, Buffer.from("world"), false);
  const bytes = writer.finish({ type: "png", minZoom: 0, maxZoom: zoom, metadata: { name: "test" } });
  expect(bytes.readBigUInt64LE(48)).toBeGreaterThan(0n); // leaf directories in use
  const archive = new PMTiles({
    getKey: () => "test",
    getBytes: async (offset: number, length: number) => ({ data: Uint8Array.from(bytes.subarray(offset, offset + length)).buffer }),
  });
  const read = async (z: number, x: number, y: number) => {
    const tile = await archive.getZxy(z, x, y);
    return tile && Buffer.from(tile.data).toString();
  };
  expect(await read(0, 0, 0)).toBe("world");
  expect(await read(zoom, 200, 100)).toBe(body.get("200/100")!.toString());
  expect(await read(zoom, 200, 200)).toBeUndefined();
  expect(await archive.getMetadata()).toEqual({ name: "test" });
});

describe("map file serving", () => {
  const folder = mkdtempSync(join(tmpdir(), "geo-"));
  let server: Server;
  let url: string;
  beforeAll(async () => {
    process.env.GEO_PATH = folder;
    writeFileSync(join(folder, "base.0123456789ab.pmtiles"), "0123456789");
    writeFileSync(join(folder, "manifest.json"), "{}");
    server = createServer((req, res) => void serveGeo(req, res).then((served) => served || res.writeHead(418).end()));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    delete process.env.GEO_PATH;
    rmSync(folder, { recursive: true, force: true });
  });

  it("answers byte ranges and caches content-named files for good", async () => {
    const part = await fetch(`${url}/geo/base.0123456789ab.pmtiles`, { headers: { range: "bytes=2-4" } });
    expect([part.status, await part.text(), part.headers.get("content-range")]).toEqual([206, "234", "bytes 2-4/10"]);
    expect(part.headers.get("cache-control")).toContain("immutable");
    const plain = await fetch(`${url}/geo/manifest.json`);
    expect(plain.headers.get("cache-control")).toBe("no-cache");
    const again = await fetch(`${url}/geo/manifest.json`, { headers: { "if-none-match": plain.headers.get("etag")! } });
    expect(again.status).toBe(304);
    expect((await fetch(`${url}/geo/base.0123456789ab.pmtiles`, { headers: { range: "bytes=50-" } })).status).toBe(416);
  });

  it("serves nothing outside its two folders", async () => {
    expect((await fetch(`${url}/geo/missing.json`)).status).toBe(404);
    for (const path of ["/geo/..%2f..%2fpackage.json", "/geo/sub/manifest.json", "/geo/secretariat.db", "/maplibre/..%2fpackage.json"]) expect((await fetch(url + path)).status, path).toBe(418);
    expect(parseRange("bytes=0-1,4-5", 10)).toBeNull();
    expect(parseRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
  });

  it("is open to delegates for map files only", () => {
    for (const path of ["/geo/manifest.json", "/geo/base.0123456789ab.pmtiles", "/maplibre/maplibre-gl-worker.mjs"]) expect(isPublicRequestAllowed("GET", path), path).toBe(true);
    for (const path of ["/geo/../.env", "/geo/a/b.json", "/geo/secretariat.db", "/maplibre/x.js", "/api/eb/crisis/world"]) expect(isPublicRequestAllowed("GET", path), path).toBe(false);
    expect(isPublicRequestAllowed("POST", "/geo/manifest.json")).toBe(false);
  });
});

describe("handheld devices", () => {
  it("are drawn lightly unless they have room to spare, and the reader may choose otherwise", () => {
    expect(resolveQuality("auto", { handheld: true, memory: 4 })).toBe("low");
    expect(resolveQuality("auto", { memory: 4 })).toBe("standard");
    expect(resolveQuality("auto", { handheld: true, memory: 8, cores: 8 })).toBe("standard");
    expect(resolveQuality("standard", { handheld: true, memory: 2 })).toBe("standard");
  });
});
