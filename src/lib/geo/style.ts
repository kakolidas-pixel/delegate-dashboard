/**
 * The whole MapLibre style as one pure function of what is to be shown. The map
 * is handed the result and works out what changed.
 */
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { Manifest } from "./manifest";
import { OVERLAY_IDS, OVERLAYS, stackPins, type OverlayFeature } from "./overlays";
import type { BaseGroup, Quality } from "./prefs";
import { BRASS, SIGNAL, THEMES, type ThemeId } from "./themes";

export type StyleInput = {
  manifest: Manifest;
  origin: string;
  theme: ThemeId;
  globe: boolean;
  quality: Quality;
  hidden: readonly string[];
  overlays: OverlayFeature[];
};

// Family names of the bundled faces: with no glyph server, labels are drawn from the browser's fonts.
const REGULAR = ["Atkinson Hyperlegible Next"];
const STRONG = ["Atkinson Hyperlegible Next Semibold"];

export function buildStyle({ manifest, origin, theme: id, globe, quality, hidden, overlays }: StyleInput): StyleSpecification {
  // Imagery can be chosen only where the operator has supplied it.
  const themeId = id === "satellite" && !manifest.satellite ? "political" : id;
  const theme = THEMES[themeId];
  const off = new Set(hidden);
  const shown = (group: BaseGroup) => !off.has(group);
  const url = (file: string) => `pmtiles://${origin}/geo/${file}`;
  const full = quality !== "low";
  const relief = manifest.terrain !== null && theme.relief !== undefined && shown("relief");

  const sources: StyleSpecification["sources"] = {
    base: { type: "vector", url: url(manifest.base.file), attribution: "Made with Natural Earth" },
    overlay: { type: "geojson", data: { type: "FeatureCollection", features: stackPins(overlays.filter((f) => !off.has(f.properties.layer))) } },
  };
  if (relief) sources.terrain = { type: "raster-dem", url: url(manifest.terrain!.file), tileSize: 256, encoding: "terrarium", attribution: "Terrain: AWS Terrain Tiles (sources in the map notes)" };
  if (themeId === "satellite") sources.satellite = { type: "raster", url: url(manifest.satellite!.file), tileSize: 256, attribution: manifest.satellite!.attribution };

  const layers: LayerSpecification[] = [];
  const add = (layer: object, visible = true) => visible && layers.push(layer as LayerSpecification);
  const base = (layerId: string, type: string, sourceLayer: string, extra: object) => ({ id: layerId, type, source: "base", "source-layer": sourceLayer, ...extra });

  add({ id: "sea", type: "background", paint: { "background-color": themeId === "satellite" ? theme.sea : theme.sea } });
  add({ id: "imagery", type: "raster", source: "satellite" }, themeId === "satellite");
  const tinted = Array.isArray(theme.land);
  const landColor = tinted ? ["match", ["get", "color"], ...(theme.land as string[]).slice(0, -1).flatMap((c, i) => [i + 1, c]), (theme.land as string[]).at(-1)] : theme.land;
  add(base("land", "fill", "land", { paint: { "fill-color": tinted ? (theme.land as string[])[0] : theme.land, "fill-antialias": false } }), themeId !== "satellite");
  // Elevation colours replace the flat fills; without the terrain file the flat fills stand.
  add({ id: "relief", type: "color-relief", source: "terrain", paint: { "color-relief-color": ["interpolate", ["linear"], ["elevation"], ...(theme.relief ?? []).flat()] } }, relief);
  add(base("countries", "fill", "countries", { paint: { "fill-color": landColor, "fill-opacity": relief || themeId === "satellite" ? 0 : 1 } }));
  add({ id: "hillshade", type: "hillshade", source: "terrain", paint: { "hillshade-exaggeration": theme.hillshade ?? 0.3, "hillshade-shadow-color": "#2c3a30" } }, relief && full);

  add(base("lakes", "fill", "lakes", { paint: { "fill-color": theme.water } }), shown("water") && themeId !== "satellite");
  add(base("rivers", "line", "rivers", { paint: { "line-color": theme.water, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 9, 2] } }), shown("water") && themeId !== "satellite");

  add(
    base("subdivisions", "line", "admin1", { minzoom: theme.adminWidth >= 1 ? 4 : 5, paint: { "line-color": theme.admin, "line-width": theme.adminWidth, "line-dasharray": [3, 2] } }),
    shown("subdivisions"),
  );
  add(base("coast", "line", "land", { paint: { "line-color": theme.border, "line-width": 0.5, "line-opacity": 0.6 } }), themeId !== "satellite");
  add(base("maritime", "line", "maritime", { paint: { "line-color": theme.seaName, "line-width": 0.8, "line-dasharray": [6, 4], "line-opacity": themeId === "maritime" ? 0.9 : 0.35 } }), shown("borders"));
  const width = ["interpolate", ["linear"], ["zoom"], 1, 0.5, 5, 1.2, 9, 2];
  add(base("borders", "line", "boundaries", { filter: ["==", ["get", "disputed"], 0], paint: { "line-color": theme.border, "line-width": width } }), shown("borders"));
  // Disputed lines are always drawn differently, whatever the theme.
  add(base("borders-disputed", "line", "boundaries", { filter: ["==", ["get", "disputed"], 1], paint: { "line-color": theme.border, "line-width": width, "line-dasharray": [2, 2] } }), shown("borders"));

  const text = (layerId: string, sourceLayer: string, size: unknown, color: string, extra: object = {}, layout: object = {}) =>
    base(layerId, "symbol", sourceLayer, {
      layout: { "text-field": ["get", "name"], "text-font": REGULAR, "text-size": size, "text-max-width": 8, ...layout },
      paint: { "text-color": color, "text-halo-color": theme.halo, "text-halo-width": 1.4 },
      ...extra,
    });
  const names = shown("names");
  add(text("sea-names", "seas", ["interpolate", ["linear"], ["zoom"], 1, 12, 6, 16], theme.seaName, {}, { "text-letter-spacing": 0.08 }), names);
  add(text("region-names", "regions", 12, theme.ink, { minzoom: 3 }, { "text-letter-spacing": 0.1 }), names && (themeId === "terrain" || themeId === "maritime"));
  add(text("subdivision-names", "admin1_labels", 12, theme.ink, { minzoom: themeId === "administrative" ? 4 : 6 }), names && shown("subdivisions"));
  add(base("settlement-dots", "circle", "places", { paint: { "circle-radius": ["case", ["==", ["get", "capital"], 1], 3.5, 2.2], "circle-color": theme.ink, "circle-stroke-color": theme.halo, "circle-stroke-width": 1 } }), shown("settlements"));
  add(
    text("settlement-names", "places", ["case", ["==", ["get", "capital"], 1], 13, 12], theme.ink, {}, { "text-variable-anchor": ["left", "right", "top", "bottom"], "text-radial-offset": 0.5, "symbol-sort-key": ["get", "rank"] }),
    shown("settlements") && names,
  );
  add(text("country-names", "country_labels", ["interpolate", ["linear"], ["zoom"], 1, 11, 5, 18], theme.ink, { maxzoom: 7 }, { "text-font": STRONG, "symbol-sort-key": ["get", "rank"] }), names);

  // Fictional matter, always above the geography. Anything short of full disclosure is dashed.
  const colour = ["match", ["get", "layer"], ...OVERLAY_IDS.slice(0, -1).flatMap((o) => [o, OVERLAYS[o].color]), OVERLAYS.released.color];
  const area = ["==", ["geometry-type"], "Polygon"];
  const dot = ["==", ["geometry-type"], "Point"];
  const exact = ["==", ["get", "level"], "full"];
  const held = ["==", ["get", "form"], "control"];
  // Effects are drawn by their own layer; labels are words without a pin.
  const plain = ["!", ["in", ["get", "form"], ["literal", ["effect", "label"]]]];
  add({ id: "overlay-area", type: "fill", source: "overlay", filter: ["all", area, ["!=", ["get", "form"], "effect"]], paint: { "fill-color": ["case", held, ["get", "tint"], colour], "fill-opacity": ["case", ["==", ["get", "contested"], 1], 0.14, exact, 0.28, 0.14] } });
  add({ id: "overlay-line", type: "line", source: "overlay", filter: ["all", ["!=", ["geometry-type"], "Point"], exact, ["!", held], ["!=", ["get", "form"], "effect"]], paint: { "line-color": colour, "line-width": ["case", ["==", ["get", "region"], 1], 3.5, 2.5] } });
  add({ id: "overlay-line-partial", type: "line", source: "overlay", filter: ["all", ["!=", ["geometry-type"], "Point"], ["!", exact]], paint: { "line-color": colour, "line-width": 2.5, "line-dasharray": [2, 1.5] } });
  // Fictional control: a dash and dot outline, never confused with a recognised boundary.
  add({ id: "overlay-control", type: "line", source: "overlay", filter: held, paint: { "line-color": ["get", "tint"], "line-width": 3, "line-dasharray": [4, 1, 1, 1] } });
  add({
    id: "overlay-point",
    type: "circle",
    source: "overlay",
    filter: ["all", dot, plain],
    paint: { "circle-radius": 10, "circle-color": ["case", exact, colour, theme.halo], "circle-stroke-color": ["case", exact, BRASS, SIGNAL], "circle-stroke-width": 2 },
  });
  const mark = [
    "match",
    ["get", "form"],
    "installation",
    "▲",
    "formation",
    "◆",
    "annotation",
    "✎",
    ["match", ["get", "layer"], ...OVERLAY_IDS.slice(0, -1).flatMap((o) => [o, OVERLAYS[o].mark]), OVERLAYS.released.mark],
  ];
  add({ id: "overlay-mark", type: "symbol", source: "overlay", filter: ["all", dot, plain], layout: { "text-field": mark, "text-font": STRONG, "text-size": 11, "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": ["case", exact, "#ffffff", theme.ink] } });
  add({ id: "overlay-title", type: "symbol", source: "overlay", layout: { "text-field": ["get", "title"], "text-font": STRONG, "text-size": ["case", ["==", ["get", "form"], "label"], 15, 13], "text-offset": ["case", ["==", ["get", "form"], "label"], ["literal", [0, 0]], ["literal", [0, 1.6]]], "text-anchor": "top" }, paint: { "text-color": theme.ink, "text-halo-color": theme.halo, "text-halo-width": 1.8 } });

  return {
    version: 8,
    projection: { type: globe && full ? "globe" : "mercator" },
    sources,
    layers,
  };
}

/** Layers that answer a click, most specific first. */
export const INSPECTABLE = ["overlay-point", "overlay-mark", "overlay-title", "overlay-line", "overlay-line-partial", "overlay-control", "overlay-area", "settlement-dots", "settlement-names", "lakes", "rivers", "subdivision-names", "subdivisions", "countries", "sea-names", "region-names"];
