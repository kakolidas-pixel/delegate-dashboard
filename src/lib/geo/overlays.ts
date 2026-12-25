/**
 * Fictional matter drawn over the real geography. It is made only from what the
 * server has already released to this viewer, and never alters the basemap.
 */
import type { Item } from "../crisis/views";
import type { Geometry as GeometrySchema } from "../crisis/types";
import { holderColour } from "./effects";

type Geometry = import("zod").output<typeof GeometrySchema>;

/** `shape` differs as well as colour, so that no layer is told apart by colour alone. */
export const OVERLAYS = {
  military: { label: "Military", color: "#e2511f", mark: "M" },
  territorial: { label: "Territorial", color: "#a0306b", mark: "T" },
  diplomatic: { label: "Diplomatic", color: "#2f6fb0", mark: "D" },
  intelligence: { label: "Intelligence", color: "#6b4fa0", mark: "I" },
  humanitarian: { label: "Humanitarian", color: "#c0392b", mark: "H" },
  economic: { label: "Economic", color: "#8a6d12", mark: "E" },
  infrastructure: { label: "Infrastructure", color: "#4d5a63", mark: "N" },
  space: { label: "Space", color: "#1f7a8c", mark: "S" },
  historical: { label: "Historical", color: "#7a5c3e", mark: "Y" },
  bulletins: { label: "Bulletins", color: "#b8913f", mark: "B" },
  released: { label: "Other released matter", color: "#3f5147", mark: "R" },
} as const;
export type OverlayId = keyof typeof OVERLAYS;
export const OVERLAY_IDS = Object.keys(OVERLAYS) as OverlayId[];

export type OverlayFeature = {
  type: "Feature";
  geometry: Geometry;
  /** `own`: the shape is the item's, not borrowed from a place it names. */
  properties: { id: string; title: string; layer: OverlayId; level: Item["level"]; region: 0 | 1; own: 0 | 1; form: string; contested: 0 | 1; tint: string };
};

const geometryOf = (item: Item): Geometry | undefined => item.geometry ?? (item.data?.geometry as Geometry | undefined);

/** A single point standing for a shape, for camera moves and for pins on a referenced place. */
export function anchor(geometry: Geometry): [number, number] {
  if (geometry.type === "Point") return geometry.coordinates;
  const points = geometry.type === "LineString" ? geometry.coordinates : geometry.coordinates[0]!.slice(0, -1);
  const [x, y] = points.reduce<[number, number]>(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
  return [x / points.length, y / points.length];
}

const data = (item: Item) => item.data ?? {};

const layerOf = (item: Item): OverlayId => {
  const stated = item.data?.layer;
  if (typeof stated === "string" && stated in OVERLAYS) return stated as OverlayId;
  if (item.kind === "formation" || item.kind === "equipment" || item.kind === "effect") return "military";
  if (item.kind === "intelligence" || item.kind === "intel_capability") return "intelligence";
  if (item.kind === "cyber_system") return "infrastructure";
  if (item.kind === "space_asset") return "space";
  if (item.kind === "diplomatic") return "diplomatic";
  if (item.kind === "economy") return "economic";
  if (item.kind === "development" && data(item).category === "humanitarian") return "humanitarian";
  if (item.kind === "publication") return "bulletins";
  return "released";
};

/**
 * Items with a shape are drawn as it. Items that only name a place are pinned there,
 * if this viewer was given the place too. The rest are not on the map at all.
 */
export function overlayFeatures(items: Item[]): OverlayFeature[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return items.flatMap((item) => {
    const own = geometryOf(item);
    const data = item.data ?? {};
    const referenced = own
      ? []
      : [data.locationId, ...(Array.isArray(data.locationIds) ? data.locationIds : [])].flatMap((id) => {
          const place = typeof id === "string" ? byId.get(id) : undefined;
          const shape = place && geometryOf(place);
          return shape ? [{ type: "Point" as const, coordinates: anchor(shape) }] : [];
        });
    const form = item.kind === "effect" || item.kind === "formation" ? item.kind : typeof data.form === "string" ? data.form : "";
    const holder = typeof data.controller === "string" ? data.controller : "";
    const title = form === "control" && holder ? `${item.title} (${data.contested ? "contested, " : ""}held by ${holder})` : item.title;
    return (own ? [own] : referenced).map((geometry) => ({
      type: "Feature" as const,
      geometry,
      properties: {
        id: item.id,
        title,
        layer: layerOf(item),
        level: item.level,
        region: data.level === "simulation" ? (1 as const) : (0 as const),
        own: own ? (1 as const) : (0 as const),
        form: own ? form : "",
        contested: data.contested ? (1 as const) : (0 as const),
        tint: holderColour(holder),
      },
    }));
  });
}

/**
 * One pin for everything at one position, so that nothing is hidden under anything
 * else. The pin is the place itself where there is one; `ids` names all of them.
 */
export function stackPins(features: OverlayFeature[]): (OverlayFeature & { properties: { ids: string } })[] {
  const stacks = new Map<string, OverlayFeature[]>();
  const rest: OverlayFeature[] = [];
  for (const feature of features) {
    if (feature.geometry.type !== "Point") rest.push(feature);
    else {
      const at = feature.geometry.coordinates.join();
      stacks.set(at, [...(stacks.get(at) ?? []), feature]);
    }
  }
  const pins = [...stacks.values()].map((stack) => {
    const lead = stack.find((f) => f.properties.own) ?? stack[0]!;
    const more = stack.length - 1;
    return { ...lead, properties: { ...lead.properties, title: more ? `${lead.properties.title} (+${more})` : lead.properties.title, ids: stack.map((f) => f.properties.id).join() } };
  });
  return [...rest.map((f) => ({ ...f, properties: { ...f.properties, ids: f.properties.id } })), ...pins];
}

export function boundsOf(features: OverlayFeature[]): [[number, number], [number, number]] | null {
  const points = features.flatMap(({ geometry }) => (geometry.type === "Point" ? [geometry.coordinates] : geometry.type === "LineString" ? geometry.coordinates : geometry.coordinates.flat()));
  if (!points.length) return null;
  const lng = points.map((p) => p[0]);
  const lat = points.map((p) => p[1]);
  return [
    [Math.min(...lng), Math.min(...lat)],
    [Math.max(...lng), Math.max(...lat)],
  ];
}
