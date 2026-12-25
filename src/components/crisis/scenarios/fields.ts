/** The record forms as a scenario needs them: what the Directorate's forms ask, and what only preparation sets. */
import { FORMATION_TYPE_IDS } from "@/lib/crisis/registry";
import { HOLDABLE, SCENARIO_KINDS } from "@/lib/crisis/scenario";
import type { Kind } from "@/lib/crisis/types";
import type { EditorObject } from "@/server/crisis/editor";
import { DOMAINS, type DomainKind, type FieldSpec } from "../directorate/fields";
import { titleOf } from "../directorate/DomainForm";

export const GROUPS: { label: string; help: string; kinds: Kind[] }[] = [
  { label: "National profiles", help: "Identity, government, structure, parameters and the confidential briefing. Set by hand for each country.", kinds: ["national_profile", "economy", "domestic"] },
  { label: "Forces and capabilities", help: "Fictional formations, inventories and assets.", kinds: ["formation", "equipment", "intel_capability", "space_asset", "cyber_system"] },
  { label: "Geography", help: "Initial places, areas, territorial control and map effects.", kinds: ["geo_feature", "effect"] },
  { label: "Diplomacy and external actors", help: "Relationships and commitments at the start, and simulated outside entities.", kinds: ["diplomatic", "external_actor"] },
  { label: "Intelligence", help: "Reports, and who holds each one at the start.", kinds: ["intelligence"] },
  { label: "News and developments", help: "Prepared articles and developments. Choose them in an event to hold them back until it fires.", kinds: ["publication", "development"] },
  { label: "Events", help: "Manual, timed and conditional events.", kinds: ["event"] },
];

export const labelOf = (kind: Kind) => (kind === "national_profile" ? "national profile" : kind === "event" ? "event" : (DOMAINS[kind as DomainKind]?.label ?? kind.replaceAll("_", " ")));

const PROFILE: FieldSpec[] = [
  { key: "name", label: "Name (the country)", type: "text" },
  { key: "officialName", label: "Official name", type: "text" },
  { key: "capital", label: "Capital", type: "text" },
  { key: "government", label: "Government structure", type: "area" },
  { key: "briefing", label: "Initial national briefing (confidential to this delegation)", type: "area" },
  {
    key: "institutions",
    label: "Institutions and offices",
    type: "list",
    add: "Add an institution",
    blank: { name: "" },
    columns: [{ key: "name", label: "Body or office" }, { key: "role", label: "Role" }, { key: "holder", label: "Holder" }, { key: "successor", label: "Successor" }],
  },
  {
    key: "echelons",
    label: "Levels of the forces",
    type: "list",
    add: "Add a level",
    blank: { term: "", type: "other" },
    columns: [{ key: "term", label: "The country's term" }, { key: "type", label: "General type", type: FORMATION_TYPE_IDS.map((t): [string, string] => [t, t]) }],
  },
  { key: "capabilities", label: "Capabilities (fictional)", type: "list", add: "Add a capability", blank: { name: "" }, columns: [{ key: "name", label: "Capability" }, { key: "value", label: "Value" }, { key: "note", label: "Note" }] },
  { key: "records", label: "National records", type: "list", add: "Add a record", blank: { title: "" }, columns: [{ key: "title", label: "Title" }, { key: "date", label: "Date" }, { key: "body", label: "Account" }] },
];

export function specFor(kind: Kind, items: EditorObject[], owner: number | null): { label: string; fields: FieldSpec[] } {
  if (kind === "national_profile") return { label: "national profile", fields: PROFILE };
  const usual = DOMAINS[kind as DomainKind];
  const extra: FieldSpec[] = [];
  if (kind === "geo_feature") extra.push({ key: "category", label: "Sort of installation", type: "text" });
  if (kind === "formation") extra.push({ key: "installationIds", label: "Installations", type: "refs", kinds: ["geo_feature"] }, { key: "heritage", label: "Historical identity", type: "text" });
  if (kind === "equipment") {
    const formations = items.filter((i) => i.kind === "formation" && i.delegationId === owner).map((i): [string, string] => [i.id, titleOf(i)]);
    extra.push({ key: "allocations", label: "Assigned to formations", type: "list", add: "Assign", blank: { formationId: "", quantity: 1 }, columns: [{ key: "formationId", label: "Formation", type: [["", "Choose"], ...formations] }, { key: "quantity", label: "Quantity", type: "number" }] });
  }
  if (kind !== "event") return { label: labelOf(kind), fields: [...usual.fields, ...extra] };
  return {
    label: "event",
    fields: [
      ...usual.fields.map((f): FieldSpec => (f.type === "trigger" ? { ...f, help: "A timed or conditional event goes to the Board for review unless a chair approves its publication after activation." } : f)),
      { key: "releaseIds", label: "Publishes when it fires", type: "refs", kinds: HOLDABLE, help: "These are held back at activation and become a scheduled publication package." },
    ],
  };
}

export const initialFor = (kind: Kind): Record<string, unknown> => (kind === "national_profile" ? { name: "" } : { ...DOMAINS[kind as DomainKind].initial, ...(kind === "event" && { releaseIds: [] }) });

export const editable = (kind: Kind) => SCENARIO_KINDS.includes(kind);

/** An untouched choice in a row is left out, so that an optional field stays absent. */
export const tidy = (data: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(data).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.map((row) => (row && typeof row === "object" ? Object.fromEntries(Object.entries(row).filter(([, v]) => v !== "")) : row)) : value,
    ]),
  );
