/** Scenario templates: configuration only. Editing one never touches a crisis already activated from it. */
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { Narrative, ScenarioConfig, SCENARIO_KINDS } from "../../lib/crisis/scenario";
import { id as uuid, KINDS, type Kind } from "../../lib/crisis/types";
import { delegation } from "../db/schema";
import { recordAudit } from "../audit";
import type { Db } from "../db/client";
import { crisisScenario, crisisScenarioAsset, crisisScenarioItem } from "../db/crisis-schema";
import type { Actor } from "../proceedings";
import { checkContent, type Reader, type Tx } from "./changes";
import { refuse, stale } from "./errors";
import { nationalRecords } from "./registry";

const Title = z.string().trim().min(1).max(200);

export const auditScenario = (tx: Tx, actor: Actor, action: string, subject: string, detail: object) =>
  recordAudit(tx, { actorKind: "eb", actorId: actor.id, actorLabel: actor.name, action, subject, detail });

export const scenarioOf = (db: Reader, scenarioId: string) =>
  db.select().from(crisisScenario).where(eq(crisisScenario.id, scenarioId)).get() ?? refuse("That scenario does not exist.", 404);

export const itemsOf = (db: Reader, scenarioId: string) =>
  db.select().from(crisisScenarioItem).where(eq(crisisScenarioItem.scenarioId, scenarioId)).orderBy(asc(crisisScenarioItem.id)).all();

export function createScenario(db: Db, actor: Actor, title: string, description = "", now = Date.now()): string {
  return db.transaction(
    (tx) => {
      const id = randomUUID();
      tx.insert(crisisScenario).values({ id, title: Title.parse(title), description, createdBy: actor.name, createdAt: now }).run();
      auditScenario(tx, actor, "crisis.scenario_created", title, { scenarioId: id });
      return id;
    },
    { behavior: "immediate" },
  );
}

export function editScenario(tx: Tx, scenarioId: string, expectedRevision: number) {
  const scenario = scenarioOf(tx, scenarioId);
  if (scenario.revision !== expectedRevision) throw stale();
  tx.update(crisisScenario).set({ revision: scenario.revision + 1 }).where(eq(crisisScenario.id, scenarioId)).run();
  return scenario;
}

export type ItemInput = { id?: string; kind: Kind; delegationId?: number | null; data: unknown; disclosure?: unknown };

export function putScenarioItem(db: Db, actor: Actor, scenarioId: string, expectedRevision: number, input: ItemInput): string {
  const id = input.id === undefined ? randomUUID() : uuid.parse(input.id);
  const kind = z.enum(KINDS).parse(input.kind);
  if (!SCENARIO_KINDS.includes(kind)) refuse("A scenario does not hold that sort of record.");
  return db.transaction(
    (tx) => {
      const scenario = editScenario(tx, scenarioId, expectedRevision);
      const content = checkContent(tx, kind, input.delegationId ?? null, input.data, input.disclosure);
      const row = { kind, delegationId: content.delegationId, data: JSON.stringify(content.data), disclosure: JSON.stringify(content.disclosure) };
      tx.insert(crisisScenarioItem)
        .values({ scenarioId, id, ...row })
        .onConflictDoUpdate({ target: [crisisScenarioItem.scenarioId, crisisScenarioItem.id], set: row })
        .run();
      auditScenario(tx, actor, "crisis.scenario_edited", scenario.title, { scenarioId, itemId: id, kind });
      return id;
    },
    { behavior: "immediate" },
  );
}

export function removeScenarioItem(db: Db, actor: Actor, scenarioId: string, expectedRevision: number, itemId: string) {
  db.transaction(
    (tx) => {
      const scenario = editScenario(tx, scenarioId, expectedRevision);
      tx.delete(crisisScenarioItem).where(and(eq(crisisScenarioItem.scenarioId, scenarioId), eq(crisisScenarioItem.id, itemId))).run();
      auditScenario(tx, actor, "crisis.scenario_edited", scenario.title, { scenarioId, removed: itemId });
    },
    { behavior: "immediate" },
  );
}

/** A copy that shares nothing with the original but the items' identifiers, which are scoped to their scenario. */
export function duplicateScenario(db: Db, actor: Actor, scenarioId: string, title: string, now = Date.now()): string {
  return db.transaction(
    (tx) => {
      const source = scenarioOf(tx, scenarioId);
      const id = randomUUID();
      tx.insert(crisisScenario)
        .values({ id, title: Title.parse(title), description: source.description, config: source.config, narrative: source.narrative, createdBy: actor.name, createdAt: now })
        .run();
      // The files themselves are written once and never changed, so both may name them.
      for (const asset of tx.select().from(crisisScenarioAsset).where(eq(crisisScenarioAsset.scenarioId, scenarioId)).all()) tx.insert(crisisScenarioAsset).values({ ...asset, scenarioId: id }).run();
      for (const item of itemsOf(tx, scenarioId)) tx.insert(crisisScenarioItem).values({ ...item, scenarioId: id }).run();
      auditScenario(tx, actor, "crisis.scenario_duplicated", title, { scenarioId: id, from: scenarioId });
      return id;
    },
    { behavior: "immediate" },
  );
}

/** General settings and planning. Like every scenario edit, neither reaches a crisis already activated. */
export function updateScenario(db: Db, actor: Actor, scenarioId: string, expectedRevision: number, patch: { title?: string; description?: string; config?: ScenarioConfig; narrative?: Narrative }) {
  db.transaction(
    (tx) => {
      const scenario = editScenario(tx, scenarioId, expectedRevision);
      const set = {
        ...(patch.title !== undefined && { title: Title.parse(patch.title) }),
        ...(patch.description !== undefined && { description: patch.description }),
        ...(patch.config && { config: JSON.stringify(ScenarioConfig.parse(patch.config)) }),
        ...(patch.narrative && { narrative: JSON.stringify(Narrative.parse(patch.narrative)) }),
      };
      tx.update(crisisScenario).set(set).where(eq(crisisScenario.id, scenarioId)).run();
      auditScenario(tx, actor, "crisis.scenario_edited", scenario.title, { scenarioId, settings: Object.keys(set) });
    },
    { behavior: "immediate" },
  );
}

/** A national package (profile, installations, formations, inventory), all of it or none. */
export function importNational(db: Db, actor: Actor, scenarioId: string, expectedRevision: number, delegationId: number, raw: unknown) {
  db.transaction(
    (tx) => {
      const scenario = editScenario(tx, scenarioId, expectedRevision);
      const country = tx.select().from(delegation).where(eq(delegation.id, delegationId)).get();
      if (!country || country.removedAt) refuse("That delegation is not on the roster.");
      const profile = itemsOf(tx, scenarioId).find((i) => i.kind === "national_profile" && i.delegationId === delegationId);
      const records = nationalRecords(raw, delegationId, country!.name, profile && { id: profile.id, data: JSON.parse(profile.data) });
      if (!records.length) refuse("The package holds nothing.");
      for (const record of records) {
        const disclosure = record.disclosure ?? (profile && record.id === profile.id ? JSON.parse(profile.disclosure) : []);
        const content = checkContent(tx, record.kind, delegationId, record.data, disclosure);
        const row = { kind: record.kind, delegationId, data: JSON.stringify(content.data), disclosure: JSON.stringify(content.disclosure) };
        tx.insert(crisisScenarioItem)
          .values({ scenarioId, id: record.id, ...row })
          .onConflictDoUpdate({ target: [crisisScenarioItem.scenarioId, crisisScenarioItem.id], set: row })
          .run();
      }
      auditScenario(tx, actor, "crisis.scenario_edited", scenario.title, { scenarioId, imported: records.length, delegationId });
    },
    { behavior: "immediate" },
  );
}
