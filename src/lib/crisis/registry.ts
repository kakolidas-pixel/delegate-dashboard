/**
 * The military registry's rules. Pure: the server applies them to the whole world
 * before anything is committed, and screens use them to arrange what they were sent.
 * Every formation, inventory and installation here is fictional scenario data.
 */

/** `rank` orders a hierarchy: a formation sits under a lower number. Null sits anywhere. */
export const FORMATION_TYPES = {
  command: { label: "Command", rank: 1 },
  corps: { label: "Corps", rank: 2 },
  fleet: { label: "Fleet", rank: 2 },
  division: { label: "Division", rank: 3 },
  flotilla: { label: "Flotilla", rank: 3 },
  wing: { label: "Wing", rank: 3 },
  brigade: { label: "Brigade", rank: 4 },
  group: { label: "Group", rank: 4 },
  regiment: { label: "Regiment", rank: 5 },
  battalion: { label: "Battalion", rank: 6 },
  squadron: { label: "Squadron", rank: 6 },
  company: { label: "Company", rank: 7 },
  reserve: { label: "Reserve", rank: null },
  other: { label: "Other", rank: null },
} as const;
export type FormationType = keyof typeof FORMATION_TYPES;
export const FORMATION_TYPE_IDS = Object.keys(FORMATION_TYPES) as [FormationType, ...FormationType[]];

export const READINESS = { ready: "Ready", partial: "Partly ready", not_ready: "Not ready" } as const;
export type Readiness = keyof typeof READINESS;
export const READINESS_IDS = Object.keys(READINESS) as [Readiness, ...Readiness[]];

/** A country's own term for a level of its structure. `under`, if given, limits what it may sit directly beneath. */
export type Echelon = { term: string; type: FormationType; under: string[] };

export type Allocation = { formationId: string; quantity: number };
type EquipmentLike = { quantity?: number; formationId?: string; allocations?: Allocation[] };

/** Older records name one formation for the whole quantity. */
export const allocationsOf = (data: EquipmentLike): Allocation[] => (data.formationId ? [{ formationId: data.formationId, quantity: data.quantity ?? 0 }] : (data.allocations ?? []));
export const unassigned = (data: EquipmentLike) => (data.quantity ?? 0) - allocationsOf(data).reduce((n, a) => n + a.quantity, 0);

const PREFIX: Record<string, string> = { national_profile: "NAT", formation: "FMN", equipment: "EQP", geo_feature: "INS" };
/** What a delegation cites in a document. Derived from the persistent identifier, so it never changes. */
export const referenceCode = (kind: string, id: string) => `${PREFIX[kind] ?? "REF"}-${id.replaceAll("-", "").slice(0, 8).toUpperCase()}`;

const same = (a: string, b: string) => a.trim().toLocaleLowerCase("en") === b.trim().toLocaleLowerCase("en");
export function typeOf(data: { type?: FormationType; echelon?: string }, echelons: Echelon[] = []): FormationType {
  const term = data.echelon ?? "";
  return data.type ?? echelons.find((e) => same(e.term, term))?.type ?? FORMATION_TYPE_IDS.find((t) => same(t, term)) ?? "other";
}

export type RegistryRecord = { id: string; kind: string; delegationId: number | null; data: unknown };
type FormationData = { name: string; echelon: string; type?: FormationType; parentId?: string; installationIds?: string[] };

/**
 * Why this set of live records cannot stand, or null. Missing targets and wrong
 * kinds are refused before this is asked.
 */
export function registryProblem(records: RegistryRecord[]): string | null {
  const byId = new Map(records.map((r) => [r.id, r]));
  const echelons = new Map(records.filter((r) => r.kind === "national_profile").map((r) => [r.delegationId, (r.data as { echelons?: Echelon[] }).echelons ?? []]));
  const formationData = (r: RegistryRecord) => r.data as FormationData;
  const parentOf = (r: RegistryRecord) => {
    const id = formationData(r).parentId;
    return id ? byId.get(id) : undefined;
  };
  const typeFor = (r: RegistryRecord) => typeOf(formationData(r), echelons.get(r.delegationId));
  const siblings = new Set<string>();
  const stocks = new Set<string>();

  // Cycles first: the checks below walk upwards.
  for (const record of records) {
    if (record.kind !== "formation") continue;
    const seen = new Set<string>();
    for (let at: RegistryRecord | undefined = record; at; at = parentOf(at)) {
      if (seen.has(at.id)) return "A formation cannot sit beneath itself.";
      seen.add(at.id);
    }
  }

  for (const record of records) {
    if (record.kind === "formation") {
      const data = formationData(record);
      const key = JSON.stringify([record.delegationId, data.parentId ?? "", data.name.toLocaleLowerCase("en"), data.echelon.toLocaleLowerCase("en")]);
      if (siblings.has(key)) return `${data.name}: there is already a formation of that name and echelon there.`;
      siblings.add(key);

      for (const id of data.installationIds ?? []) {
        const site = byId.get(id);
        if ((site?.data as { form?: string } | undefined)?.form !== "installation") return `${data.name}: only an installation can be associated with a formation.`;
        if (site!.delegationId !== null && site!.delegationId !== record.delegationId) return `${data.name}: that installation belongs to another delegation.`;
      }

      const parent = parentOf(record);
      if (!parent) continue;
      const above = formationData(parent);
      if (parent.delegationId !== record.delegationId) return `${data.name}: a formation and the one above it belong to the same delegation.`;

      const under = echelons.get(record.delegationId)?.find((e) => same(e.term, data.echelon))?.under ?? [];
      if (under.length) {
        if (!under.some((term) => same(term, above.echelon))) return `${data.name}: in this structure a ${data.echelon} sits under ${under.join(" or ")}, not ${above.echelon}.`;
        continue;
      }

      const type = typeFor(record);
      const rank = FORMATION_TYPES[type].rank;
      if (rank === null) continue;
      // Reserves and unranked formations are looked through to the nearest ranked one above.
      let higher: RegistryRecord | undefined = parent;
      while (higher && FORMATION_TYPES[typeFor(higher)].rank === null) higher = parentOf(higher);
      if (!higher) continue;
      const aboveType = typeFor(higher);
      const nested = type === "command" && aboveType === "command";
      if (!nested && FORMATION_TYPES[aboveType].rank! >= rank)
        return `${data.name}: a ${FORMATION_TYPES[type].label.toLowerCase()} cannot sit under a ${FORMATION_TYPES[aboveType].label.toLowerCase()}.`;
    }

    if (record.kind === "equipment") {
      const data = record.data as EquipmentLike & { name: string; category: string };
      const stock = JSON.stringify([record.delegationId, data.name.toLocaleLowerCase("en"), data.category.toLocaleLowerCase("en")]);
      if (stocks.has(stock)) return `${data.name}: this inventory is already recorded. Change its quantity instead.`;
      stocks.add(stock);
      for (const { formationId } of allocationsOf(data))
        if (byId.has(formationId) && byId.get(formationId)!.delegationId !== record.delegationId) return `${data.name}: equipment is assigned to the owning delegation's formations only.`;
    }
  }
  return null;
}

/** Depth-first, parents before children, siblings by name. A formation whose parent is absent is shown at the top. */
export function hierarchy<T extends { id: string; data?: Record<string, unknown> }>(formations: T[]): { record: T; depth: number }[] {
  const ids = new Set(formations.map((f) => f.id));
  const children = new Map<string, T[]>();
  for (const f of [...formations].sort((a, b) => String(a.data?.name).localeCompare(String(b.data?.name), "en", { numeric: true }))) {
    const parentId = f.data?.parentId;
    const parent = typeof parentId === "string" && ids.has(parentId) ? parentId : "";
    children.set(parent, [...(children.get(parent) ?? []), f]);
  }
  const walk = (parent: string, depth: number): { record: T; depth: number }[] => (children.get(parent) ?? []).flatMap((record) => [{ record, depth }, ...walk(record.id, depth + 1)]);
  return walk("", 0);
}
