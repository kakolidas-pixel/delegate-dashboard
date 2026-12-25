/**
 * A minimal synthetic scenario for development. It is not a storyline and not an
 * allocation: it needs the demonstration committee, whose states are invented,
 * and places its one feature in open ocean.
 */
import { randomUUID } from "node:crypto";
import { asc, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { committee, delegation, ebUser } from "../db/schema";
import { putScenarioItem, createScenario, type ItemInput } from "./scenarios";

export const DEV_SCENARIO_TITLE = "Development fixture (synthetic)";

export function createDevScenario(db: Db): string {
  if (!db.select().from(committee).get()?.isDemo) throw new Error("The development scenario is only added to demonstration data.");
  const member = db.select().from(ebUser).get();
  const [first, second] = db.select().from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.position), asc(delegation.name)).limit(2).all();
  if (!member || !first || !second) throw new Error("Seed the demonstration data first.");
  const actor = { id: member.id, name: member.displayName };
  const scenario = createScenario(db, actor, DEV_SCENARIO_TITLE, "Two invented states, one fictional point. For testing only.");
  const [place, formation] = [randomUUID(), randomUUID()];
  const open = { audience: "public", level: "full" };
  const items: ItemInput[] = [
    { id: place, kind: "geo_feature", data: { name: "Test Point", geometry: { type: "Point", coordinates: [-30, 0] }, level: "local", layer: "historical" }, disclosure: [open] },
    { kind: "national_profile", delegationId: first.id, data: { name: first.name, briefing: "Synthetic briefing one." } },
    { kind: "national_profile", delegationId: second.id, data: { name: second.name, briefing: "Synthetic briefing two." } },
    { id: formation, kind: "formation", delegationId: first.id, data: { name: "Test Formation", echelon: "Battalion", locationId: place } },
    { kind: "equipment", delegationId: first.id, data: { name: "Test drone", category: "unmanned", quantity: 2, formationId: formation } },
    {
      kind: "intelligence",
      data: { title: "Test report", source: "Synthetic source", reportedAt: Date.UTC(2040, 0, 1), confidence: "low", verification: "unverified", body: "Invented content for testing.", locationIds: [place] },
      disclosure: [{ audience: "selected", delegations: [second.id], level: "redacted", shown: { title: "A report", text: "[redacted]" } }],
    },
    { kind: "publication", data: { title: "Test bulletin", body: "Invented content for testing.", locationIds: [place] }, disclosure: [open] },
    { kind: "event", data: { title: "Test event", trigger: { type: "manual" }, enabled: false } },
  ];
  items.forEach((item, i) => putScenarioItem(db, actor, scenario, i + 1, item));
  return scenario;
}
