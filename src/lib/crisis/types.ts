/** The shapes of crisis objects, shared by scenarios, live state and drafts. */
import { z } from "zod";
import { CONTINUITY, DEVELOPMENT_STATUS, DEVELOPMENT_TIMING, DEVELOPMENTS, indicatorsOf, POLICY_STATUS, type NationKind } from "./indicators";
import { allocationsOf, FORMATION_TYPE_IDS, READINESS_IDS, type Allocation } from "./registry";

export const KINDS = ["national_profile", "geo_feature", "formation", "equipment", "intelligence", "diplomatic", "publication", "adjudication", "event", "effect", "intel_capability", "space_asset", "cyber_system", "economy", "domestic", "development", "external_actor"] as const;
export type Kind = (typeof KINDS)[number];

/** What sort of thing a published article is. Readers are always told. */
export const PUBLICATION_CATEGORIES = ["bulletin", "news", "claim", "briefing"] as const;
export type PublicationCategory = (typeof PUBLICATION_CATEGORIES)[number];
export const CHANGE_OPS = ["create", "update", "retire"] as const;
export const DOCUMENT_TYPES = ["directive", "communique", "press_release", "agreement"] as const;
export const ACTOR_CATEGORIES = { international_organisation: "International organisation", media: "Media organisation", government: "Non-participating government", individual: "Individual", other: "Other" } as const;
export const INTERNET = ["unstated", "permitted", "not_permitted"] as const;

/** Each is opened and closed on its own. All start closed. */
export const CHANNEL_LABELS = {
  delegate_access: "Delegate crisis access",
  directive: "Directives",
  communique: "Communiqués",
  press_release: "Press releases",
  signature: "Agreement signatures",
  intelligence_sharing: "Intelligence sharing",
} as const;
export type Channel = keyof typeof CHANNEL_LABELS;
export const CHANNELS = Object.keys(CHANNEL_LABELS) as [Channel, ...Channel[]];

export const id = z.uuid();
const delegationId = z.number().int().positive();
const line = z.string().trim().min(1).max(200);
const prose = z.string().max(20_000);
const time = z.number().int();
const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export const Geometry = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("Point"), coordinates: position }),
  z.strictObject({ type: z.literal("LineString"), coordinates: z.array(position).min(2).max(2000) }),
  z.strictObject({ type: z.literal("Polygon"), coordinates: z.array(z.array(position).min(4).max(2000)).min(1).max(20) }),
]);
/** How a feature is meant, beyond its shape. */
export const FORMS = ["point", "line", "area", "region", "label", "annotation", "installation", "control"] as const;
export type Form = (typeof FORMS)[number];
/** Presentation only: a symbol on a fictional map. None carries a range, a yield or a flight path. */
export const EFFECTS = {
  strike: { label: "Strike", shapes: ["Point"] },
  movement: { label: "Movement", shapes: ["LineString"] },
  smoke: { label: "Smoke", shapes: ["Point", "Polygon"] },
  disruption: { label: "Disruption", shapes: ["Polygon"] },
  emergency: { label: "Emergency pulse", shapes: ["Point"] },
  transition: { label: "Territorial transition", shapes: ["Polygon"] },
} as const;
export type EffectType = keyof typeof EFFECTS;
export const EFFECT_TYPES = Object.keys(EFFECTS) as [EffectType, ...EffectType[]];
export const LAYERS = ["military", "territorial", "diplomatic", "intelligence", "humanitarian", "economic", "infrastructure", "space", "historical"] as const;
const condition = z.enum(["operational", "degraded", "disabled", "destroyed"]);
const locations = z.array(id).max(20).default([]);
const short = z.string().trim().max(200).default("");
const quantity = z.number().int().min(0).max(1_000_000);
const readiness = z.enum(READINESS_IDS).default("ready");
const several = z.array(id).max(20).default([]);
const percent = z.number().int().min(0).max(100);

/* Fictional intelligence, unmanned, space and cyber records. Descriptions of a
   scenario only: nothing here observes, tracks, targets or connects to anything. */
export const STANDINGS = { fact: "Fictional reality", assessment: "National assessment", public: "Public information" } as const;
export const CONFIDENCE = ["low", "moderate", "high"] as const;
export const VERIFICATION = ["unverified", "corroborated", "contradicted", "disproven"] as const;
export const COMPLETENESS = ["complete", "partial", "fragmentary"] as const;
export const DISCIPLINES = ["reconnaissance", "surveillance", "collection", "assessment", "counterintelligence"] as const;
export const PROFICIENCY = ["limited", "developed", "advanced"] as const;
export const UNMANNED_DOMAINS = ["air", "surface", "subsurface", "ground"] as const;
export const UNMANNED_ROLES = ["reconnaissance", "surveillance", "relay", "logistics", "other"] as const;
export const ORBITS = { LEO: "Low Earth orbit", MEO: "Medium Earth orbit", GEO: "Geostationary orbit", HEO: "Highly elliptical orbit" } as const;
export type Orbit = keyof typeof ORBITS;
export const MISSIONS = ["communications", "navigation", "earth_observation", "early_warning", "signals", "science", "other"] as const;
export const AVAILABILITY = ["available", "degraded", "unavailable"] as const;
export const SECTORS = ["government", "communications", "finance", "energy", "transport", "health", "water", "defence", "other"] as const;
export const CYBER_STATUS = ["normal", "disrupted", "recovering", "offline"] as const;
/** Never leaves the server for any audience but the Board, at any level of disclosure. */
export const PRIVATE_FIELDS = ["boardNote", "misleading", "dueAt", "triggerCondition", "releaseIds"] as const;

const keysOf = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
/** One optional number for each indicator a record holds. An unstated figure is absent, never zero. */
const figuresOf = (record: NationKind) =>
  Object.fromEntries(
    indicatorsOf(record).map((i) => {
      const number = z.number().min(i.min).max(i.max);
      return [i.key, (i.unit === "percent" ? number : number.int()).optional()];
    }),
  ) as Record<string, z.ZodOptional<z.ZodNumber>>;
const distinct = (rows: { name: string }[]) => new Set(rows.map((r) => r.name.toLocaleLowerCase("en"))).size === rows.length;
const remark = z.string().max(2000).default("");

export const DATA = {
  national_profile: z.strictObject({
    name: line,
    government: prose.default(""),
    briefing: prose.default(""),
    officialName: short,
    capital: short,
    /** Bodies and offices. The one record of who leads and who would follow. */
    institutions: z
      .array(
        z.strictObject({
          name: line,
          role: short,
          holder: short,
          status: z.enum(["functioning", "impaired", "suspended", "vacant"]).optional(),
          successor: short.optional(),
          /** Marks an office of national leadership. */
          leader: z.enum(["yes"]).optional(),
        }),
      )
      .max(40)
      .default([]),
    /** The country's own terms for the levels of its forces. */
    echelons: z.array(z.strictObject({ term: line, type: z.enum(FORMATION_TYPE_IDS), under: z.array(line).max(20).default([]) })).max(60).default([]),
    /** Fictional parameters, set by hand. Never totalled or ranked. */
    capabilities: z.array(z.strictObject({ name: line, value: short, note: z.string().max(2000).default("") })).max(60).default([]),
    records: z.array(z.strictObject({ title: line, date: short, body: z.string().max(4000).default("") })).max(100).default([]),
    /** Retired: figures live in the economy and domestic records. Only the empty value older profiles hold is accepted. */
    indicators: z.strictObject({}, "Economic and domestic figures are recorded in the economy and domestic records.").optional(),
  }),
  geo_feature: z.strictObject({
    name: line,
    geometry: Geometry,
    level: z.enum(["global", "administrative", "simulation", "local"]),
    layer: z.enum(LAYERS),
    note: prose.default(""),
    form: z.enum(FORMS).optional(),
    /** For an installation: what sort of place it is. */
    category: line.optional(),
    /** For territorial control: the fictional actor shown as holding the area. The basemap is not changed. */
    controller: line.optional(),
    contested: z.boolean().optional(),
    condition: condition.optional(),
  }),
  effect: z.strictObject({
    name: line,
    effect: z.enum(EFFECT_TYPES),
    geometry: Geometry,
    layer: z.enum(LAYERS).default("military"),
    repeat: z.boolean().default(false),
    /** For a transition: who is shown as holding the area before and after. */
    from: line.optional(),
    to: line.optional(),
    note: prose.default(""),
  }),
  formation: z.strictObject({
    name: line,
    echelon: line,
    /** The general kind behind the local term. */
    type: z.enum(FORMATION_TYPE_IDS).optional(),
    parentId: id.optional(),
    installationIds: z.array(id).max(20).default([]),
    readiness,
    /** A publicly documented historical identity, if the formation carries one. */
    heritage: z.string().max(2000).optional(),
    note: prose.optional(),
    locationId: id.optional(),
    /** A simulated position of its own, instead of a place it names. */
    geometry: Geometry.optional(),
    condition: condition.default("operational"),
    available: z.boolean().default(true),
  }),
  equipment: z
    .strictObject({
      name: line,
      category: line,
      quantity,
      /** Of the quantity, how many are out of use. */
      unavailable: quantity.default(0),
      readiness,
      condition: condition.default("operational"),
      note: prose.optional(),
      /** The whole quantity with one formation. Kept for older records; `allocations` otherwise. */
      formationId: id.optional(),
      /** Present for a fictional unmanned system, such as a drone. */
      unmanned: z.strictObject({ domain: z.enum(UNMANNED_DOMAINS), role: z.enum(UNMANNED_ROLES) }).optional(),
      allocations: z.array(z.strictObject({ formationId: id, quantity: quantity.min(1) })).max(200).default([]),
    })
    .refine((e) => !e.formationId || !e.allocations.length, "Assign by one means only.")
    .refine((e) => e.unavailable <= e.quantity, "No more can be unavailable than are held.")
    .refine((e) => new Set(e.allocations.map((a) => a.formationId)).size === e.allocations.length, "Each formation is allocated to once.")
    .refine((e) => e.allocations.reduce((n, a) => n + a.quantity, 0) <= e.quantity, "More is allocated than is held."),
  intelligence: z
    .strictObject({
      title: line,
      source: line,
      /** Simulation time. */
      reportedAt: time,
      confidence: z.enum(CONFIDENCE),
      verification: z.enum(VERIFICATION),
      body: prose,
      locationIds: locations,
      standing: z.enum(["fact", "assessment", "public"]).default("assessment"),
      /** Whose assessment or publication it is, as written for readers. */
      assessedBy: short,
      completeness: z.enum(COMPLETENESS).default("complete"),
      outdated: z.boolean().default(false),
      aboutIds: several,
      contradictsIds: several,
      supersedesIds: several,
      attachmentIds: z.array(id).max(10).default([]),
      boardNote: prose.default(""),
      /** Deliberately false within the narrative. Known to the Board only. */
      misleading: z.boolean().default(false),
    })
    .refine((r) => r.standing !== "fact" || !r.misleading, "Fictional reality cannot itself be misleading."),
  intel_capability: z.strictObject({
    name: line,
    discipline: z.enum(DISCIPLINES),
    proficiency: z.enum(PROFICIENCY).default("developed"),
    condition: condition.default("operational"),
    available: z.boolean().default(true),
    locationId: id.optional(),
    note: prose.default(""),
  }),
  space_asset: z
    .strictObject({
      name: line,
      form: z.enum(["satellite", "constellation"]).default("satellite"),
      total: z.number().int().min(1).max(10_000).default(1),
      outOfService: z.number().int().min(0).max(10_000).default(0),
      orbit: z.enum(["LEO", "MEO", "GEO", "HEO"]),
      /** Where the schematic draws it. Not an orbital element of anything real. */
      inclination: z.number().int().min(0).max(180).default(45),
      phase: z.number().int().min(0).max(359).default(0),
      mission: z.enum(MISSIONS),
      ownerName: short,
      operator: short,
      condition: condition.default("operational"),
      services: z.array(z.strictObject({ name: line, availability: z.enum(AVAILABILITY) })).max(20).default([]),
      /** Delegations which, in the scenario, may use the service. Each is told only about itself. */
      accessIds: z.array(delegationId).max(200).default([]),
      note: prose.default(""),
    })
    .refine((s) => s.form === "constellation" || s.total === 1, "A single satellite counts as one.")
    .refine((s) => s.outOfService <= s.total, "No more can be out of service than there are."),
  cyber_system: z.strictObject({
    name: line,
    sector: z.enum(SECTORS),
    operator: short,
    availability: percent,
    integrity: percent,
    resilience: percent,
    status: z.enum(CYBER_STATUS).default("normal"),
    disruption: prose.default(""),
    recovery: prose.default(""),
    /** Simulation time. */
    expectedRecovery: time.optional(),
    locationIds: locations,
    dependsOnIds: several,
    note: prose.default(""),
  }),
  economy: z.strictObject({
    name: line,
    ...figuresOf("economy"),
    /** Why the figures stand where they do, for whoever is shown them. */
    advisory: prose.default(""),
    boardNote: prose.default(""),
  }),
  domestic: z.strictObject({
    name: line,
    ...figuresOf("domestic"),
    continuity: z.enum(keysOf(CONTINUITY)).optional(),
    continuityNote: prose.default(""),
    services: z.array(z.strictObject({ name: line, availability: percent, note: remark })).max(40).refine(distinct, "Each essential service is listed once.").default([]),
    policies: z
      .array(z.strictObject({ name: line, status: z.enum(keysOf(POLICY_STATUS)), since: short, note: remark }))
      .max(60)
      .refine(distinct, "Each emergency policy is listed once.")
      .default([]),
    advisory: prose.default(""),
    boardNote: prose.default(""),
  }),
  development: z.strictObject({
    title: line,
    category: z.enum(keysOf(DEVELOPMENTS)),
    status: z.enum(keysOf(DEVELOPMENT_STATUS)).default("ongoing"),
    body: prose.default(""),
    /** Simulation time. */
    datedAt: time.optional(),
    locationIds: locations,
    timing: z.enum(keysOf(DEVELOPMENT_TIMING)).default("immediate"),
    /** For a delayed one: the simulation time the Board means to bring it about. */
    dueAt: time.optional(),
    /** For a conditional one: what it waits for, in the Board's words. */
    triggerCondition: z.string().max(2000).default(""),
    /** Set by the Board when a delayed or conditional development happens. */
    occurred: z.boolean().default(false),
  }),
  /** A simulated entity outside the delegate allocations. Nothing is ever sent to anyone real. */
  external_actor: z.strictObject({
    name: line,
    category: z.enum(keysOf(ACTOR_CATEGORIES)),
    body: prose.default(""),
    boardNote: prose.default(""),
  }),
  diplomatic: z.strictObject({
    title: line,
    type: z.enum(["relationship", "agreement", "commitment"]),
    parties: z.array(delegationId).max(200),
    status: line,
    body: prose.default(""),
  }),
  publication: z.strictObject({
    title: line,
    body: prose,
    byline: z.string().max(200).default(""),
    locationIds: locations,
    /** Simulation time, for reading a place's documents in order. */
    datedAt: time.optional(),
    relatedIds: z.array(id).max(20).default([]),
    category: z.enum(PUBLICATION_CATEGORIES).default("news"),
    /** One line for the projector's marquee. */
    marquee: z.string().trim().max(160).default(""),
    /** Puts the article in the projector's spotlight, with this introduction. */
    spotlight: z.boolean().default(false),
    standfirst: z.string().trim().max(400).default(""),
    breaking: z.boolean().default(false),
    /** What a later revision put right, shown to readers. */
    correction: z.string().trim().max(1000).default(""),
  }),
  adjudication: z.strictObject({
    title: line,
    outcome: z.enum(["executed", "partially_executed", "unsuccessful", "deferred", "interrupted", "infeasible", "withdrawn", "clarification_required"]),
    /** Authorising, starting and finishing are different things. */
    progress: z.enum(["none", "authorised", "initiated", "completed"]),
    notes: prose.default(""),
  }),
  event: z.strictObject({
    title: line,
    trigger: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("manual") }),
      z.strictObject({ type: z.literal("conference_time"), at: time }),
      z.strictObject({ type: z.literal("simulation_time"), at: time }),
      z.strictObject({ type: z.literal("conditional"), condition: prose }),
    ]),
    preapproved: z.boolean().default(false),
    enabled: z.boolean().default(true),
    /** In a scenario: items held back at activation and published by this event. */
    releaseIds: z.array(id).max(50).default([]),
  }),
} satisfies Record<Kind, z.ZodType>;
export type Data<K extends Kind = Kind> = z.output<(typeof DATA)[K]>;

/** A delayed or conditional development which has not yet happened. */
export const isHeld = (data: unknown) => {
  const d = data as { timing?: string; occurred?: boolean };
  return (d.timing === "delayed" || d.timing === "conditional") && !d.occurred;
};

/**
 * Who is told what. Beyond a delegation's own national records, no rule means
 * the Board only. Anything short of full shows
 * only what the Board wrote in `shown`: nothing is ever derived from the record.
 */
/** National records: a delegation sees its own in full without a rule, unless the Board withholds it. */
export const OWN_KINDS: readonly Kind[] = ["national_profile", "formation", "equipment", "intel_capability", "space_asset", "cyber_system", "economy", "domestic"];
/** A delegation has one live record of each of these, so a figure has one place to be. */
export const SINGLE_KINDS: readonly Kind[] = ["national_profile", "economy", "domestic"];
/** An installation that names a delegation is that delegation's record too. */
export const isNational = (kind: Kind, data: unknown) => OWN_KINDS.includes(kind) || (kind === "geo_feature" && (data as { form?: string }).form === "installation");

export const Disclosure = z
  .strictObject({
    /** `owner` is used only with `withheld`, to switch off the automatic sight of an own record. */
    audience: z.enum(["public", "all", "selected", "all_except", "owner"]),
    delegations: z.array(delegationId).max(200).default([]),
    level: z.enum(["full", "approximate", "redacted", "headline", "withheld"]),
    /** Delayed disclosure: nothing is sent before this conference time. */
    releaseAt: time.optional(),
    shown: z
      .strictObject({
        title: line,
        text: prose.optional(),
        geometry: Geometry.optional(),
        /** A redacted variant of a report may state these, as the Board words them. */
        report: z.strictObject({ source: line.optional(), reportedAt: time.optional(), confidence: z.enum(CONFIDENCE).optional(), verification: z.enum(VERIFICATION).optional() }).optional(),
      })
      .optional(),
  })
  .refine((r) => (r.audience === "owner") === (r.level === "withheld"), "Withholding is for the owner, and is the only rule about the owner.")
  .refine((r) => r.level !== "withheld" || (!r.shown && r.releaseAt === undefined), "A withheld rule shows nothing and takes no time.")
  .refine((r) => r.level === "full" || r.level === "withheld" || r.shown, "Write what is to be shown: only a full disclosure sends the record itself.")
  .refine((r) => r.level !== "headline" || (!r.shown?.text && !r.shown?.geometry && !r.shown?.report), "A headline is a title only.")
  .refine((r) => (r.audience === "selected" || r.audience === "all_except") === r.delegations.length > 0, "Name delegations for, and only for, a selected or all-except audience.");
export type Disclosure = z.output<typeof Disclosure>;
export const Disclosures = z.array(Disclosure).max(20);

export type Reference = { to: string; relation: string; kinds: readonly Kind[] };

/** Every object one object points at, and what that may be. */
export function references(kind: Kind, data: unknown): Reference[] {
  const d = data as { parentId?: string; locationId?: string; formationId?: string; quantity?: number; allocations?: Allocation[]; installationIds?: string[]; locationIds?: string[]; relatedIds?: string[]; aboutIds?: string[]; contradictsIds?: string[]; supersedesIds?: string[]; dependsOnIds?: string[] };
  const to = (ids: (string | undefined)[], relation: string, kinds: readonly Kind[]) => [...new Set(ids)].flatMap((i) => (i ? [{ to: i, relation, kinds }] : []));
  switch (kind) {
    case "formation":
      return [...to([d.parentId], "parent", ["formation"]), ...to([d.locationId], "location", ["geo_feature"]), ...to(d.installationIds ?? [], "installation", ["geo_feature"])];
    case "equipment":
      return to(allocationsOf(d).map((a) => a.formationId), "formation", ["formation"]);
    case "intelligence":
      return [
        ...to(d.locationIds ?? [], "location", ["geo_feature"]),
        ...to(d.aboutIds ?? [], "about", KINDS),
        ...to(d.contradictsIds ?? [], "contradicts", ["intelligence"]),
        ...to(d.supersedesIds ?? [], "supersedes", ["intelligence"]),
      ];
    case "intel_capability":
      return to([d.locationId], "location", ["geo_feature"]);
    case "cyber_system":
      return [...to(d.locationIds ?? [], "location", ["geo_feature"]), ...to(d.dependsOnIds ?? [], "depends_on", ["cyber_system", "space_asset"])];
    case "development":
      return to(d.locationIds ?? [], "location", ["geo_feature"]);
    case "publication":
      return [...to(d.locationIds ?? [], "location", ["geo_feature"]), ...to(d.relatedIds ?? [], "related", KINDS)];
    default:
      return [];
  }
}
