/**
 * The national indicators, defined once. Each is held in exactly one record: the
 * economy or the domestic record of one delegation. Everything else that shows a
 * figure reads it from there. Nothing here runs on its own: no budgets, markets,
 * taxation or recurring calculation.
 */
export type Unit = "usd" | "percent" | "index";
export type NationKind = "economy" | "domestic";
export type Indicator = { key: string; record: NationKind; label: string; unit: Unit; min: number; max: number };

const usd = (key: string, label: string): Indicator => ({ key, record: "economy", label, unit: "usd", min: 0, max: 1e15 });
const index = (record: NationKind, key: string, label: string): Indicator => ({ key, record, label, unit: "index", min: 0, max: 100 });

export const INDICATORS: readonly Indicator[] = [
  usd("gdp", "GDP"),
  usd("treasury", "Treasury"),
  { key: "inflation", record: "economy", label: "Inflation (annual)", unit: "percent", min: -100, max: 1_000_000 },
  usd("debt", "Debt"),
  index("economy", "economicStability", "Economic stability"),
  index("economy", "industrialCapacity", "Industrial capacity"),
  index("economy", "energySecurity", "Energy security"),
  index("economy", "foodSecurity", "Food security"),
  index("economy", "supplyChainIntegrity", "Supply-chain integrity"),
  index("domestic", "publicConfidence", "Public confidence"),
  index("domestic", "politicalStability", "Political stability"),
  index("domestic", "internalSecurity", "Internal security"),
  index("domestic", "civilianResilience", "Civilian resilience"),
];
export const INDICATOR_KEYS = INDICATORS.map((i) => i.key) as [string, ...string[]];
export const indicatorsOf = (record: NationKind) => INDICATORS.filter((i) => i.record === record);
export const isNationKind = (kind: string): kind is NationKind => kind === "economy" || kind === "domestic";

export const CONTINUITY = { normal: "Normal", contingency: "Contingency arrangements", disrupted: "Disrupted", collapsed: "Collapsed" } as const;
export const POLICY_STATUS = { proposed: "Proposed", in_force: "In force", suspended: "Suspended", lifted: "Lifted" } as const;
export const DEVELOPMENTS = { leadership: "Leadership", domestic: "Domestic", humanitarian: "Humanitarian" } as const;
export const DEVELOPMENT_STATUS = { emerging: "Emerging", ongoing: "Ongoing", contained: "Contained", resolved: "Resolved" } as const;
/** When a fictional development takes hold. Nothing fires by itself: the Board brings held ones about. */
export const DEVELOPMENT_TIMING = { immediate: "Immediate", continuing: "Continuing", delayed: "Delayed", conditional: "Conditional" } as const;

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
export function formatIndicator(value: unknown, unit: Unit): string {
  if (typeof value !== "number") return "Not stated";
  return unit === "usd" ? money.format(value) : unit === "percent" ? `${value}%` : `${value} / 100`;
}

/** Debt against GDP, worked out when read so that it can never disagree with either. */
export const debtRatio = (data: Record<string, unknown>): number | null =>
  typeof data.debt === "number" && typeof data.gdp === "number" && data.gdp > 0 ? Math.round((data.debt / data.gdp) * 1000) / 10 : null;

export const ADJUSTMENTS = { set: "Set to", add: "Add or subtract", scale: "Change by percent" } as const;
export type Adjustment = keyof typeof ADJUSTMENTS;

/** The result of one adjustment, or why it cannot be made. Used to preview and to apply. */
export function adjust(indicator: Indicator, current: unknown, op: Adjustment, amount: number): { value: number } | { problem: string } {
  if (!Number.isFinite(amount)) return { problem: "Give a number." };
  if (op !== "set" && typeof current !== "number") return { problem: `${indicator.label} is not stated. Set it first.` };
  const raw = op === "set" ? amount : op === "add" ? (current as number) + amount : (current as number) * (1 + amount / 100);
  const value = indicator.unit === "percent" ? Math.round(raw * 10) / 10 : Math.round(raw);
  if (value < indicator.min || value > indicator.max) return { problem: `${indicator.label} would be outside ${indicator.min} to ${indicator.max}.` };
  return { value };
}

/** What a past state of a record says: figures and its explanation, never references or Board notes. */
export function figures(kind: NationKind, data: Record<string, unknown>): Record<string, unknown> {
  const keys = [...indicatorsOf(kind).map((i) => i.key), "advisory", ...(kind === "domestic" ? ["continuity"] : [])];
  return Object.fromEntries(keys.flatMap((key) => (data[key] === undefined ? [] : [[key, data[key]]])));
}
