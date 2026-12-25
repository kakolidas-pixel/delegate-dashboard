/** Everything the Scenario Builder shows. Board only. */
import { asc, desc, isNull, sql } from "drizzle-orm";
import type { Validation } from "../../lib/crisis/scenario";
import type { Viewer } from "../../lib/crisis/visibility";
import type { Db } from "../db/client";
import { crisisScenario, crisisScenarioItem } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import type { EditorObject } from "./editor";
import { snapshotOf, timelineOf } from "./instantiate";
import { liveInstance } from "./instance";
import { rehearsals } from "./rehearsal";
import { assetsOf } from "./scenario-assets";
import { previewScenario, validateScenario } from "./scenario-validate";
import { scenarioOf } from "./scenarios";

/**
 * Validation activates the scenario as a trial, which holds the database for as
 * long as that takes. A screen that keeps asking is answered from the last one
 * while the scenario is unchanged. Activation always checks afresh.
 */
const CHECK_MS = 60_000;
const checked = new WeakMap<Db, { key: string; at: number; value: Validation }>();
function validationOf(db: Db, id: string, revision: number, now: number) {
  const key = `${id}:${revision}`;
  const last = checked.get(db);
  if (last?.key === key && now - last.at < CHECK_MS) return last.value;
  const value = validateScenario(db, id, now);
  checked.set(db, { key, at: now, value });
  return value;
}

/** `as`: "public", a delegation number, or "board". Without it no preview is worked out. */
export function scenarioDesk(db: Db, options: { id?: string | null; as?: string | null } = {}, now = Date.now()) {
  const counts = new Map(
    db.select({ id: crisisScenarioItem.scenarioId, n: sql<number>`count(*)` }).from(crisisScenarioItem).groupBy(crisisScenarioItem.scenarioId).all().map((r) => [r.id, r.n]),
  );
  const scenarios = db
    .select({ id: crisisScenario.id, title: crisisScenario.title })
    .from(crisisScenario)
    .orderBy(desc(crisisScenario.createdAt), asc(crisisScenario.id))
    .all()
    .map((s) => ({ ...s, items: counts.get(s.id) ?? 0 }));
  const chosen = scenarios.find((s) => s.id === options.id)?.id ?? null;
  const as = options.as ?? "";
  const viewer: Viewer | null = as === "public" ? { kind: "public" } : /^[1-9]\d{0,8}$/.test(as) ? { kind: "delegation", id: Number(as) } : null;
  const live = liveInstance(db);

  const selected = () => {
    if (!chosen) return null;
    const row = scenarioOf(db, chosen);
    const snapshot = snapshotOf(db, chosen);
    return {
      id: chosen,
      title: row.title,
      description: row.description,
      revision: row.revision,
      config: snapshot.config,
      narrative: snapshot.narrative,
      items: snapshot.items.map((i) => ({ ...i, revision: 0 })) as EditorObject[],
      assets: assetsOf(db, chosen).map((a) => ({ id: a.id, name: a.name, size: a.size })),
      timeline: timelineOf(snapshot.items),
      validation: validationOf(db, chosen, row.revision, now),
      // An audience asked for and not understood is shown nothing.
      preview: as === "board" || viewer ? previewScenario(db, chosen, viewer, now) : null,
    };
  };

  return {
    now,
    scenarios,
    delegations: db.select({ id: delegation.id, name: delegation.name, code: delegation.code }).from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.name)).all(),
    live: live && live.status !== "concluded" ? { title: live.title, status: live.status } : null,
    rehearsals: rehearsals(db, now),
    selected: selected(),
  };
}
export type ScenarioDesk = ReturnType<typeof scenarioDesk>;
export type SelectedScenario = NonNullable<ScenarioDesk["selected"]>;
