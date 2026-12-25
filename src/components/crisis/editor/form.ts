/** The editor's working copy of one object, and the change it turns into. */
import { EFFECTS, EFFECT_TYPES, type Disclosure, type EffectType, type Kind } from "@/lib/crisis/types";
import { geometryProblem, pointsOf, shapeOf, type Shape } from "@/lib/geo/validate";
import type { EditorObject } from "@/server/crisis/editor";

export const FEATURE_TOOLS = {
  point: "Point",
  line: "Line",
  area: "Polygon area",
  region: "Custom region",
  label: "Label",
  annotation: "Annotation",
  installation: "Fictional installation",
  control: "Territorial control",
} as const;
export type Tool = keyof typeof FEATURE_TOOLS | "formation" | "publication" | "intelligence" | `effect.${EffectType}`;

export const TOOL_GROUPS: [string, [Tool, string][]][] = [
  ["Geography", Object.entries(FEATURE_TOOLS) as [Tool, string][]],
  ["Forces", [["formation", "Simulated formation"]]],
  ["Effects (presentation only)", EFFECT_TYPES.map((e) => [`effect.${e}`, EFFECTS[e].label])],
  ["Documents", [["publication", "Article or release"], ["intelligence", "Intelligence report"]]],
];

export type ShapeType = Shape["type"];
export const effectOf = (tool: Tool) => (tool.startsWith("effect.") ? (tool.slice(7) as EffectType) : null);
export const isDocumentTool = (tool: Tool) => tool === "publication" || tool === "intelligence";

export function shapesFor(tool: Tool): readonly ShapeType[] {
  const effect = effectOf(tool);
  if (effect) return EFFECTS[effect].shapes;
  if (tool === "line") return ["LineString"];
  if (tool === "area" || tool === "region" || tool === "control") return ["Polygon"];
  if (isDocumentTool(tool)) return [];
  if (tool === "installation" || tool === "annotation") return ["Point", "Polygon"];
  return ["Point"];
}

export type Form = {
  entityId: string | null;
  /** The object as it was when opened, to notice another chair's change before saving over it. */
  seen: string | null;
  base: Record<string, unknown>;
  tool: Tool;
  name: string;
  layer: string;
  note: string;
  controller: string;
  contested: boolean;
  delegationId: number | null;
  echelon: string;
  from: string;
  to: string;
  repeat: boolean;
  body: string;
  byline: string;
  source: string;
  confidence: string;
  verification: string;
  /** Simulation time, as a UTC datetime-local value. */
  when: string;
  locationIds: string[];
  relatedIds: string[];
  shape: ShapeType | null;
  points: [number, number][];
  rules: Disclosure[];
};

export const fingerprint = (o: EditorObject) => JSON.stringify([o.data, o.disclosure, o.delegationId]);
export const toLocal = (ms: number) => new Date(ms).toISOString().slice(0, 16);

export function blank(tool: Tool): Form {
  return {
    entityId: null,
    seen: null,
    base: {},
    tool,
    name: "",
    layer: tool === "control" || tool === "effect.transition" ? "territorial" : tool === "intelligence" ? "intelligence" : "military",
    note: "",
    controller: "",
    contested: false,
    delegationId: null,
    echelon: "",
    from: "",
    to: "",
    repeat: tool !== "effect.strike" && tool !== "effect.transition",
    body: "",
    byline: "",
    source: "",
    confidence: "low",
    verification: "unverified",
    when: "2040-01-01T00:00",
    locationIds: [],
    relatedIds: [],
    shape: shapesFor(tool)[0] ?? null,
    points: [],
    rules: [],
  };
}

const EDITABLE: readonly Kind[] = ["geo_feature", "effect", "formation", "publication", "intelligence"];

/** Null for kinds edited elsewhere. */
export function open(object: EditorObject): Form | null {
  if (!EDITABLE.includes(object.kind)) return null;
  // Validated by the server's schema for its kind before it was ever stored.
  const d = object.data as Partial<Record<"name" | "title" | "layer" | "note" | "controller" | "echelon" | "from" | "to" | "body" | "byline" | "source" | "confidence" | "verification" | "level", string>> & {
    geometry?: Shape;
    effect?: EffectType;
    form?: Tool;
    contested?: boolean;
    repeat?: boolean;
    datedAt?: number;
    reportedAt?: number;
    locationIds?: string[];
    relatedIds?: string[];
  };
  const tool: Tool =
    object.kind === "effect"
      ? `effect.${d.effect!}`
      : object.kind === "geo_feature"
        ? (d.form ?? (d.geometry?.type === "LineString" ? "line" : d.geometry?.type === "Polygon" ? (d.level === "simulation" ? "region" : "area") : "point"))
        : (object.kind as Tool);
  const at = d.datedAt ?? d.reportedAt;
  const start = blank(tool);
  return {
    ...start,
    entityId: object.id,
    seen: fingerprint(object),
    base: object.data,
    name: d.name ?? d.title ?? "",
    layer: d.layer ?? start.layer,
    note: d.note ?? "",
    controller: d.controller ?? "",
    contested: Boolean(d.contested),
    delegationId: object.delegationId,
    echelon: d.echelon ?? "",
    from: d.from ?? "",
    to: d.to ?? "",
    repeat: d.repeat ?? start.repeat,
    body: d.body ?? "",
    byline: d.byline ?? "",
    source: d.source ?? "",
    confidence: d.confidence ?? start.confidence,
    verification: d.verification ?? start.verification,
    when: at === undefined ? "" : toLocal(at),
    locationIds: d.locationIds ?? [],
    relatedIds: d.relatedIds ?? [],
    shape: d.geometry?.type ?? start.shape,
    points: d.geometry ? pointsOf(d.geometry) : [],
    rules: object.disclosure,
  };
}

export const kindOf = (tool: Tool): Kind => (effectOf(tool) ? "effect" : tool === "formation" || tool === "publication" || tool === "intelligence" ? tool : "geo_feature");
export const ownsNational = (tool: Tool) => tool === "formation" || tool === "installation";

/** The change to put in a draft, or what is missing. The server checks it again. */
export function changeFrom(form: Form): { problem: string } | { change: object } {
  const kind = kindOf(form.tool);
  const geometry = form.shape ? shapeOf(form.shape, form.points) : null;
  if (!form.name.trim()) return { problem: "Give it a name." };
  if (geometry) {
    const problem = geometryProblem(geometry);
    if (problem) return { problem };
  }
  // A formation may stand on a named place instead of a position of its own.
  if (!geometry && shapesFor(form.tool).length && !(kind === "formation" && !form.points.length)) return { problem: "Draw its shape on the map first." };
  const when = form.when ? Date.parse(`${form.when}Z`) : undefined;
  const keep = <T,>(value: T | undefined | "") => (value === "" ? undefined : value);
  const data =
    kind === "geo_feature"
      ? {
          name: form.name,
          geometry,
          level: form.tool === "region" || form.tool === "control" ? "simulation" : ((form.base.level as string | undefined) ?? "local"),
          layer: form.layer,
          note: form.note,
          form: form.tool,
          controller: form.tool === "control" ? keep(form.controller) : undefined,
          contested: form.tool === "control" ? form.contested : undefined,
          condition: form.base.condition,
          category: form.base.category,
        }
      : kind === "effect"
        ? { name: form.name, effect: effectOf(form.tool), geometry, layer: form.layer, repeat: form.repeat, from: form.tool === "effect.transition" ? keep(form.from) : undefined, to: form.tool === "effect.transition" ? keep(form.to) : undefined, note: form.note }
        : kind === "formation"
          ? { ...form.base, name: form.name, echelon: form.echelon || "Formation", geometry: geometry ?? undefined, locationId: keep(form.locationIds[0] ?? "") }
          : kind === "publication"
            ? { ...form.base, title: form.name, body: form.body, byline: form.byline, locationIds: form.locationIds, relatedIds: form.relatedIds, datedAt: when }
            : { ...form.base, title: form.name, body: form.body, source: form.source || "Unattributed", reportedAt: when ?? 0, confidence: form.confidence, verification: form.verification, locationIds: form.locationIds };
  return { change: { op: form.entityId ? "update" : "create", ...(form.entityId && { entityId: form.entityId }), kind, delegationId: ownsNational(form.tool) ? form.delegationId : ((form.seen && form.delegationId) || null), data, disclosure: form.rules } };
}
