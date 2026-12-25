/** What one viewer may be sent of one object. Pure; run on the server only. */
import { references, type Disclosure, type Kind } from "./types";

export type Viewer = { kind: "public" } | { kind: "delegation"; id: number };

const RANK = { full: 3, redacted: 2, approximate: 1, headline: 0 } as const;
/** A rule that shows something. */
export type Shown = Disclosure & { level: keyof typeof RANK };

function reaches(rule: Disclosure, viewer: Viewer): boolean {
  if (rule.audience === "owner") return false;
  if (rule.audience === "public") return true;
  if (viewer.kind === "public") return false;
  if (rule.audience === "all") return true;
  return rule.delegations.includes(viewer.id) === (rule.audience === "selected");
}

const OWN: Shown = { audience: "selected", delegations: [], level: "full" };

/**
 * The most informative rule that applies now, or null: the viewer is sent nothing
 * at all. `owner` is the delegation whose national record this is, if it is one.
 */
export function ruleFor(rules: Disclosure[], viewer: Viewer, now: number, owner: number | null = null): Shown | null {
  let best: Shown | null = null;
  for (const rule of rules as Shown[])
    if (reaches(rule, viewer) && (rule.releaseAt === undefined || now >= rule.releaseAt) && (!best || RANK[rule.level] > RANK[best.level])) best = rule;
  const own = viewer.kind === "delegation" && viewer.id === owner && !rules.some((r) => r.level === "withheld");
  return own && best?.level !== "full" ? OWN : best;
}

/** Removes pointers to objects the viewer has not been given in full or in part. */
export function withoutHiddenReferences(kind: Kind, data: object, visible: ReadonlySet<string>): Record<string, unknown> {
  const hidden = new Set(references(kind, data).flatMap((r) => (visible.has(r.to) ? [] : [r.to])));
  return Object.fromEntries(
    Object.entries(data).flatMap(([key, value]) => {
      if (typeof value === "string" && hidden.has(value)) return [];
      // An entry that is, or names, something hidden goes with it: an allocation is one.
      if (Array.isArray(value)) return [[key, value.filter((v) => !hidden.has(typeof v === "string" ? v : ((v as { formationId?: string } | null)?.formationId ?? "")))]];
      return [[key, value]];
    }),
  );
}
