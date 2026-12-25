/** What each intelligence, space, cyber, economy and domestic record asks for. The server validates the result. */
import { FORMATION_TYPE_IDS, READINESS_IDS } from "@/lib/crisis/registry";
import { CONTINUITY, DEVELOPMENT_STATUS, DEVELOPMENT_TIMING, DEVELOPMENTS, indicatorsOf, POLICY_STATUS, type NationKind } from "@/lib/crisis/indicators";
import { CATEGORY_LABELS } from "@/lib/crisis/publication";
import { ACTOR_CATEGORIES, AVAILABILITY, COMPLETENESS, EFFECTS, FORMS, LAYERS, CONFIDENCE, CYBER_STATUS, DISCIPLINES, MISSIONS, ORBITS, PROFICIENCY, SECTORS, STANDINGS, VERIFICATION, type Kind } from "@/lib/crisis/types";

export type DomainKind = "intelligence" | "intel_capability" | "space_asset" | "cyber_system" | "economy" | "domestic" | "development" | "geo_feature" | "effect" | "formation" | "equipment" | "diplomatic" | "external_actor" | "publication" | "event";

/** The consequences a change set covers, and the records each is written in. */
export const CONSEQUENCE_DOMAINS: { label: string; kinds: DomainKind[] }[] = [
  { label: "Geographical", kinds: ["geo_feature", "effect"] },
  { label: "Military", kinds: ["formation", "equipment"] },
  { label: "Intelligence", kinds: ["intelligence", "intel_capability"] },
  { label: "Space", kinds: ["space_asset"] },
  { label: "Cyber", kinds: ["cyber_system"] },
  { label: "Economic", kinds: ["economy"] },
  { label: "Domestic", kinds: ["domestic", "development"] },
  { label: "Diplomatic", kinds: ["diplomatic", "external_actor"] },
  { label: "News and events", kinds: ["publication", "event"] },
];
type Option = [string, string];
const words = (values: readonly string[]): Option[] => values.map((v) => [v, v.replaceAll("_", " ")]);
const CONDITIONS = words(["operational", "degraded", "disabled", "destroyed"]);

export type Column = { key: string; label: string; type?: "number" | Option[] };
export type FieldSpec = { key: string; label: string; help?: string } & (
  | { type: "text" | "area" | "number" | "money" | "check" | "time" | "services" | "delegations" | "files" | "geometry" | "trigger" }
  /** Several rows of the same parts. `blank` is a new row. */
  | { type: "list"; columns: Column[]; blank: Record<string, unknown>; add: string }
  | { type: "select"; options: Option[] }
  /** One record, or several, of these kinds. "any" allows every kind. */
  | { type: "ref" | "refs"; kinds: readonly Kind[] | "any" }
);

const figures = (record: NationKind): FieldSpec[] =>
  indicatorsOf(record).map((i) => ({
    key: i.key,
    label: i.unit === "usd" ? `${i.label} (US dollars)` : i.unit === "percent" ? `${i.label}, percent` : `${i.label} (0 to 100)`,
    type: i.unit === "usd" ? "money" : "number",
  }));
const ADVICE: FieldSpec[] = [
  { key: "advisory", label: "Advisory (why things stand as they do; sent with a full disclosure)", type: "area" },
  { key: "boardNote", label: "Board note (never sent)", type: "area" },
];

export const DOMAINS: Record<DomainKind, { label: string; fields: FieldSpec[]; initial: Record<string, unknown> }> = {
  intelligence: {
    label: "intelligence report",
    initial: { standing: "assessment", confidence: "low", verification: "unverified", completeness: "complete", outdated: false, misleading: false, body: "", source: "", reportedAt: 0 },
    fields: [
      { key: "title", label: "Title", type: "text" },
      { key: "standing", label: "Standing", type: "select", options: Object.entries(STANDINGS) },
      { key: "assessedBy", label: "Assessing authority or outlet (as readers see it)", type: "text" },
      { key: "source", label: "Source identity", type: "text" },
      { key: "reportedAt", label: "Reported (simulation time, UTC)", type: "time" },
      { key: "confidence", label: "Confidence", type: "select", options: words(CONFIDENCE) },
      { key: "verification", label: "Verification", type: "select", options: words(VERIFICATION) },
      { key: "completeness", label: "Completeness", type: "select", options: words(COMPLETENESS) },
      { key: "outdated", label: "Outdated", type: "check" },
      { key: "body", label: "Report", type: "area" },
      { key: "locationIds", label: "Map references", type: "refs", kinds: ["geo_feature"] },
      { key: "aboutIds", label: "About these records", type: "refs", kinds: "any", help: "A reader sees a link only to records also released to them." },
      { key: "contradictsIds", label: "Contradicts", type: "refs", kinds: ["intelligence"] },
      { key: "supersedesIds", label: "Replaces", type: "refs", kinds: ["intelligence"] },
      { key: "attachmentIds", label: "Attachments", type: "files", help: "Sent to delegations only with a full disclosure. File names are shown to readers." },
      { key: "misleading", label: "Deliberately misleading (Board only, never sent)", type: "check" },
      { key: "boardNote", label: "Board note (never sent)", type: "area" },
    ],
  },
  intel_capability: {
    label: "intelligence capability",
    initial: { discipline: "reconnaissance", proficiency: "developed", condition: "operational", available: true, note: "" },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "discipline", label: "Discipline", type: "select", options: words(DISCIPLINES) },
      { key: "proficiency", label: "Proficiency", type: "select", options: words(PROFICIENCY) },
      { key: "condition", label: "Condition", type: "select", options: CONDITIONS },
      { key: "available", label: "Available", type: "check" },
      { key: "locationId", label: "Based at", type: "ref", kinds: ["geo_feature"] },
      { key: "note", label: "Note (sent with a full disclosure)", type: "area" },
    ],
  },
  space_asset: {
    label: "space asset",
    initial: { form: "satellite", total: 1, outOfService: 0, orbit: "LEO", inclination: 45, phase: 0, mission: "communications", condition: "operational", services: [], accessIds: [], note: "" },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "form", label: "Form", type: "select", options: words(["satellite", "constellation"]) },
      { key: "total", label: "Satellites in it", type: "number" },
      { key: "outOfService", label: "Of which out of service", type: "number" },
      { key: "orbit", label: "Orbital class", type: "select", options: Object.entries(ORBITS) },
      { key: "inclination", label: "Drawn inclination (degrees)", type: "number" },
      { key: "phase", label: "Drawn starting position (degrees)", type: "number" },
      { key: "mission", label: "Mission", type: "select", options: words(MISSIONS) },
      { key: "ownerName", label: "Owner (as readers see it)", type: "text" },
      { key: "operator", label: "Operator", type: "text" },
      { key: "condition", label: "Condition", type: "select", options: CONDITIONS },
      { key: "services", label: "Services", type: "services" },
      { key: "accessIds", label: "Delegations with service access", type: "delegations", help: "Each is told only whether it has access." },
      { key: "note", label: "Note (sent with a full disclosure)", type: "area" },
    ],
  },
  cyber_system: {
    label: "digital system",
    initial: { sector: "government", availability: 100, integrity: 100, resilience: 50, status: "normal", disruption: "", recovery: "", note: "" },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "sector", label: "Sector", type: "select", options: words(SECTORS) },
      { key: "operator", label: "Operator", type: "text" },
      { key: "status", label: "Status", type: "select", options: words(CYBER_STATUS) },
      { key: "availability", label: "Availability (0 to 100)", type: "number" },
      { key: "integrity", label: "Integrity (0 to 100)", type: "number" },
      { key: "resilience", label: "Resilience (0 to 100)", type: "number" },
      { key: "disruption", label: "Disruption", type: "area" },
      { key: "recovery", label: "Recovery", type: "area" },
      { key: "expectedRecovery", label: "Recovery expected (simulation time, UTC)", type: "time" },
      { key: "locationIds", label: "Map references", type: "refs", kinds: ["geo_feature"] },
      { key: "dependsOnIds", label: "Depends on", type: "refs", kinds: ["cyber_system", "space_asset"] },
      { key: "note", label: "Note (sent with a full disclosure)", type: "area" },
    ],
  },
  economy: {
    label: "economy",
    initial: { name: "", advisory: "", boardNote: "" },
    fields: [{ key: "name", label: "Name (the country)", type: "text" }, ...figures("economy"), ...ADVICE],
  },
  domestic: {
    label: "domestic conditions",
    initial: { name: "", continuityNote: "", services: [], policies: [], advisory: "", boardNote: "" },
    fields: [
      { key: "name", label: "Name (the country)", type: "text" },
      ...figures("domestic"),
      { key: "continuity", label: "Government continuity", type: "select", options: [["", "Not stated"], ...Object.entries(CONTINUITY)] },
      { key: "continuityNote", label: "Continuity arrangements", type: "area" },
      {
        key: "services",
        label: "Essential services",
        type: "list",
        add: "Add a service",
        blank: { name: "", availability: 100, note: "" },
        columns: [{ key: "name", label: "Service" }, { key: "availability", label: "Available (percent)", type: "number" }, { key: "note", label: "Note" }],
      },
      {
        key: "policies",
        label: "Emergency policies",
        type: "list",
        add: "Add a policy",
        blank: { name: "", status: "proposed", since: "", note: "" },
        columns: [{ key: "name", label: "Policy" }, { key: "status", label: "Status", type: Object.entries(POLICY_STATUS) }, { key: "since", label: "Since" }, { key: "note", label: "Note" }],
      },
      ...ADVICE,
    ],
  },
  development: {
    label: "development",
    initial: { category: "domestic", status: "ongoing", body: "", locationIds: [] },
    fields: [
      { key: "title", label: "Title", type: "text" },
      { key: "category", label: "Kind", type: "select", options: Object.entries(DEVELOPMENTS) },
      { key: "status", label: "Status", type: "select", options: Object.entries(DEVELOPMENT_STATUS) },
      { key: "datedAt", label: "Dated (simulation time, UTC)", type: "time" },
      { key: "body", label: "Account", type: "area" },
      { key: "locationIds", label: "Map references", type: "refs", kinds: ["geo_feature"] },
      { key: "timing", label: "Takes hold", type: "select", options: Object.entries(DEVELOPMENT_TIMING) },
      { key: "dueAt", label: "Delayed until (simulation time, UTC; Board only)", type: "time" },
      { key: "triggerCondition", label: "Condition it waits for (Board only)", type: "area" },
      { key: "occurred", label: "It has now happened", type: "check" },
    ],
  },
  geo_feature: {
    label: "place or area",
    initial: { name: "", geometry: { type: "Point", coordinates: [0, 0] }, level: "local", layer: "military", note: "" },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "geometry", label: "Shape", type: "geometry" },
      { key: "level", label: "Level", type: "select", options: words(["global", "administrative", "simulation", "local"]) },
      { key: "layer", label: "Layer", type: "select", options: words(LAYERS) },
      { key: "form", label: "Meaning", type: "select", options: [["", "Not stated"], ...words(FORMS)] },
      { key: "controller", label: "Holder (for territorial control)", type: "text" },
      { key: "contested", label: "Contested", type: "check" },
      { key: "condition", label: "Condition", type: "select", options: [["", "Not stated"], ...CONDITIONS] },
      { key: "note", label: "Note (sent with a full disclosure)", type: "area" },
    ],
  },
  effect: {
    label: "map effect",
    initial: { name: "", effect: "emergency", geometry: { type: "Point", coordinates: [0, 0] }, layer: "military", repeat: false, note: "" },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "effect", label: "Effect", type: "select", options: Object.entries(EFFECTS).map(([id, e]) => [id, `${e.label} (${e.shapes.join(" or ")})`]) },
      { key: "geometry", label: "Shape", type: "geometry" },
      { key: "layer", label: "Layer", type: "select", options: words(LAYERS) },
      { key: "repeat", label: "Repeats", type: "check" },
      { key: "note", label: "Note (sent with a full disclosure)", type: "area" },
    ],
  },
  formation: {
    label: "formation",
    initial: { name: "", echelon: "", readiness: "ready", condition: "operational", available: true },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "echelon", label: "Echelon (the country's own term)", type: "text" },
      { key: "type", label: "General type", type: "select", options: [["", "Not stated"], ...words(FORMATION_TYPE_IDS)] },
      { key: "parentId", label: "Part of", type: "ref", kinds: ["formation"] },
      { key: "locationId", label: "Based at", type: "ref", kinds: ["geo_feature"] },
      { key: "readiness", label: "Readiness", type: "select", options: words(READINESS_IDS) },
      { key: "condition", label: "Condition", type: "select", options: CONDITIONS },
      { key: "available", label: "Available", type: "check" },
      { key: "note", label: "Note (sent with a full disclosure)", type: "area" },
    ],
  },
  equipment: {
    label: "equipment",
    initial: { name: "", category: "", quantity: 0, unavailable: 0, readiness: "ready", condition: "operational", allocations: [] },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "category", label: "Category", type: "text" },
      { key: "quantity", label: "Held", type: "number" },
      { key: "unavailable", label: "Of which unavailable", type: "number" },
      { key: "readiness", label: "Readiness", type: "select", options: words(READINESS_IDS) },
      { key: "condition", label: "Condition", type: "select", options: CONDITIONS },
      { key: "note", label: "Note (sent with a full disclosure)", type: "area" },
    ],
  },
  diplomatic: {
    label: "diplomatic record",
    initial: { title: "", type: "relationship", parties: [], status: "", body: "" },
    fields: [
      { key: "title", label: "Title", type: "text" },
      { key: "type", label: "Sort", type: "select", options: words(["relationship", "agreement", "commitment"]) },
      { key: "parties", label: "Parties", type: "delegations" },
      { key: "status", label: "Standing", type: "text" },
      { key: "body", label: "Description", type: "area" },
    ],
  },
  external_actor: {
    label: "external actor",
    initial: { name: "", category: "international_organisation", body: "", boardNote: "" },
    fields: [
      { key: "name", label: "Name", type: "text" },
      { key: "category", label: "Sort", type: "select", options: Object.entries(ACTOR_CATEGORIES) },
      { key: "body", label: "Description", type: "area" },
      { key: "boardNote", label: "Board note (never sent)", type: "area" },
    ],
  },
  publication: {
    label: "publication",
    initial: { title: "", body: "", byline: "", locationIds: [], relatedIds: [], category: "news", marquee: "", spotlight: false, standfirst: "", breaking: false, correction: "" },
    fields: [
      { key: "title", label: "Headline", type: "text" },
      { key: "category", label: "Sort", type: "select", options: Object.entries(CATEGORY_LABELS) },
      { key: "byline", label: "Byline", type: "text" },
      { key: "body", label: "Text", type: "area" },
      { key: "datedAt", label: "Dated (simulation time, UTC)", type: "time" },
      { key: "locationIds", label: "Map references", type: "refs", kinds: ["geo_feature"] },
      { key: "marquee", label: "Marquee headline", type: "text" },
      { key: "spotlight", label: "Spotlight on the projector", type: "check" },
      { key: "standfirst", label: "Spotlight introduction", type: "area" },
      { key: "breaking", label: "Breaking news", type: "check" },
      { key: "correction", label: "Correction note (shown to readers)", type: "text" },
    ],
  },
  event: {
    label: "held event",
    initial: { title: "", trigger: { type: "manual" }, preapproved: false, enabled: true },
    fields: [
      { key: "title", label: "Title", type: "text" },
      { key: "trigger", label: "Waits for", type: "trigger" },
      { key: "enabled", label: "Enabled", type: "check" },
    ],
  },
};

export const AVAILABILITIES = words(AVAILABILITY);
