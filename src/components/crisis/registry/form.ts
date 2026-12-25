/** The registry's working copy of one record. The server validates whatever it turns into. */
import { allocationsOf, FORMATION_TYPE_IDS, type Echelon } from "@/lib/crisis/registry";
import type { Disclosure } from "@/lib/crisis/types";
import type { EditorObject } from "@/server/crisis/editor";

export type FormKind = "national_profile" | "formation" | "equipment" | "geo_feature";
export type Values = Record<string, string>;
export type Form = {
  entityId: string | null;
  seen: string | null;
  kind: FormKind;
  base: Record<string, unknown>;
  values: Values;
  /** The values as opened: a list left untouched is kept exactly as it was. */
  opened: Values;
  allocations: { formationId: string; quantity: string }[];
  installationIds: string[];
  rules: Disclosure[];
};

export const fingerprint = (o: EditorObject) => JSON.stringify([o.data, o.disclosure, o.delegationId]);

/** One entry to a line, its parts divided by a bar. */
export const LISTS = {
  institutions: { label: "Institutions", help: "Name | role | held by | status (functioning, impaired, suspended, vacant) | successor | yes if national leadership. Only the first is required.", keys: ["name", "role", "holder", "status", "successor", "leader"] },
  echelons: { label: "Force structure", help: `Local term | type | may sit under (terms, comma separated). Types: ${FORMATION_TYPE_IDS.join(", ")}`, keys: ["term", "type", "under"] },
  capabilities: { label: "Capability parameters (fictional)", help: "Name | value | note", keys: ["name", "value", "note"] },
  records: { label: "National records", help: "Title | date | text", keys: ["title", "date", "body"] },
} as const;
type ListId = keyof typeof LISTS;
const LIST_IDS = Object.keys(LISTS) as ListId[];

const toLines = (id: ListId, rows: unknown) =>
  ((rows as Record<string, unknown>[] | undefined) ?? [])
    .map((row) => LISTS[id].keys.map((k) => (Array.isArray(row[k]) ? (row[k] as string[]).join(", ") : String(row[k] ?? "").replace(/\s*\n\s*/g, " "))).join(" | "))
    .join("\n");

export const fromLines = (id: ListId, value: string) =>
  value
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const parts = line.split("|").map((part) => part.trim());
      const { keys } = LISTS[id];
      const row = Object.fromEntries(keys.map((k, i) => [k, i === keys.length - 1 ? parts.slice(i).join(" | ") : (parts[i] ?? "")])) as Record<string, string>;
      if (id === "institutions") {
        for (const key of ["status", "leader"]) row[key] = row[key]!.toLowerCase();
        for (const key of ["status", "successor", "leader"]) if (!row[key]) delete row[key];
      }
      return id === "echelons" ? ({ term: row.term!, type: (row.type || "other").toLowerCase(), under: (row.under ?? "").split(",").map((t) => t.trim()).filter(Boolean) } as Echelon) : row;
    });

export function openForm(kind: FormKind, object?: EditorObject, preset: Values = {}): Form {
  const d = object?.data ?? {};
  const values: Values = { ...preset };
  for (const [key, value] of Object.entries(d)) if (["string", "number", "boolean"].includes(typeof value)) values[key] = String(value);
  if (kind === "national_profile") for (const id of LIST_IDS) values[id] = toLines(id, d[id]);
  const unmanned = d.unmanned as { domain: string; role: string } | undefined;
  if (kind === "equipment" && unmanned) Object.assign(values, unmanned);
  const geometry = d.geometry as { type: string; coordinates: [number, number] } | undefined;
  if (kind === "geo_feature" && geometry?.type === "Point") {
    values.longitude = String(geometry.coordinates[0]);
    values.latitude = String(geometry.coordinates[1]);
  }
  return {
    entityId: object?.id ?? null,
    seen: object ? fingerprint(object) : null,
    kind,
    base: d,
    values,
    opened: { ...values },
    allocations: kind === "equipment" ? allocationsOf(d).map((a) => ({ formationId: a.formationId, quantity: String(a.quantity) })) : [],
    installationIds: (d.installationIds as string[] | undefined) ?? [],
    rules: object?.disclosure ?? [],
  };
}

export function dataFrom(form: Form): { problem: string } | { data: Record<string, unknown> } {
  const v = form.values;
  const name = v.name?.trim();
  if (!name) return { problem: "Give it a name." };
  const optional = (value: string | undefined) => value?.trim() || undefined;
  const data: Record<string, unknown> = { ...form.base, name };

  if (form.kind === "national_profile") {
    for (const key of ["officialName", "capital", "government", "briefing"]) data[key] = v[key] ?? "";
    for (const id of LIST_IDS) data[id] = v[id] === form.opened[id] && form.base[id] !== undefined ? form.base[id] : fromLines(id, v[id] ?? "");
  }
  if (form.kind === "formation") {
    Object.assign(data, {
      echelon: v.echelon?.trim() || "Formation",
      type: optional(v.type),
      parentId: optional(v.parentId),
      locationId: optional(v.locationId),
      installationIds: form.installationIds,
      condition: v.condition || "operational",
      readiness: v.readiness || "ready",
      available: v.available !== "false",
      heritage: optional(v.heritage),
      note: optional(v.note),
    });
  }
  if (form.kind === "equipment") {
    const quantity = Number(v.quantity);
    const unavailable = Number(v.unavailable || 0);
    const allocations = form.allocations.map((a) => ({ formationId: a.formationId, quantity: Number(a.quantity) }));
    if (!v.category?.trim()) return { problem: "Say what category it is." };
    if (![quantity, unavailable, ...allocations.map((a) => a.quantity)].every((n) => Number.isInteger(n) && n >= 0)) return { problem: "Quantities are whole numbers." };
    if (allocations.some((a) => !a.formationId || a.quantity < 1)) return { problem: "Each assignment needs a formation and at least one item." };
    data.unmanned = v.domain ? { domain: v.domain, role: v.role || "reconnaissance" } : undefined;
    Object.assign(data, { category: v.category, quantity, unavailable, allocations, formationId: undefined, condition: v.condition || "operational", readiness: v.readiness || "ready", note: optional(v.note) });
  }
  if (form.kind === "geo_feature") {
    let geometry = form.base.geometry;
    // An area drawn on the map is left as it is unless a point is written over it.
    if (optional(v.latitude) || optional(v.longitude) || !geometry) {
      const [latitude, longitude] = [Number(v.latitude), Number(v.longitude)];
      if (!optional(v.latitude) || !optional(v.longitude) || !(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) return { problem: "Give a latitude and a longitude." };
      geometry = { type: "Point", coordinates: [longitude, latitude] };
    }
    Object.assign(data, { geometry, form: "installation", level: form.base.level ?? "local", layer: form.base.layer ?? "military", category: optional(v.category), condition: v.condition || "operational", note: v.note ?? "" });
  }
  return { data };
}
