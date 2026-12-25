/** Files prepared for a scenario. Written once, never changed; removing one drops only the scenario's record of it. */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { MAX_SCENARIO_ASSETS_BYTES } from "../../lib/crisis/scenario";
import { id as uuid } from "../../lib/crisis/types";
import type { Db } from "../db/client";
import { crisisScenarioAsset } from "../db/crisis-schema";
import { documentsDir, sha256Of } from "../documents/storage";
import type { Actor } from "../proceedings";
import { MAX_ATTACHMENT, safeName, typeOf } from "./attachments";
import type { Reader } from "./changes";
import { refuse } from "./errors";
import { auditScenario, editScenario, itemsOf } from "./scenarios";

const pathOf = (assetId: string) => join(documentsDir(), "crisis-scenario", uuid.parse(assetId));

export const assetsOf = (db: Reader, scenarioId: string) =>
  db.select().from(crisisScenarioAsset).where(eq(crisisScenarioAsset.scenarioId, scenarioId)).orderBy(asc(crisisScenarioAsset.name), asc(crisisScenarioAsset.id)).all();

/** The bytes, or null if the file is missing or no longer what was recorded. */
export function assetBytes(asset: { id: string; sha256: string }): Buffer | null {
  if (!existsSync(pathOf(asset.id))) return null;
  const data = readFileSync(pathOf(asset.id));
  return sha256Of(data) === asset.sha256 ? data : null;
}

export function writeAsset(assetId: string, data: Uint8Array) {
  mkdirSync(join(documentsDir(), "crisis-scenario"), { recursive: true, mode: 0o700 });
  if (!existsSync(pathOf(assetId))) writeFileSync(pathOf(assetId), data, { flag: "wx", mode: 0o400 });
  else if (sha256Of(readFileSync(pathOf(assetId))) !== sha256Of(data)) refuse("A different file is already stored under that identifier.");
}

export function addAsset(db: Db, actor: Actor, scenarioId: string, expectedRevision: number, file: { name: string; data: Uint8Array }, now = Date.now()) {
  if (!file.data.length || file.data.length > MAX_ATTACHMENT) refuse(`Attach a file of up to ${MAX_ATTACHMENT / 1024 / 1024} MB.`);
  const mime = typeOf(file.data);
  const name = safeName(file.name);
  const id = randomUUID();
  return db.transaction(
    (tx) => {
      const scenario = editScenario(tx, scenarioId, expectedRevision);
      if (assetsOf(tx, scenarioId).reduce((n, a) => n + a.size, file.data.length) > MAX_SCENARIO_ASSETS_BYTES)
        refuse(`A scenario holds up to ${MAX_SCENARIO_ASSETS_BYTES / 1024 / 1024} MB of files, so that it can be exported and imported.`);
      writeAsset(id, file.data);
      tx.insert(crisisScenarioAsset).values({ scenarioId, id, name, mime, size: file.data.length, sha256: sha256Of(file.data), addedBy: actor.name, addedAt: now }).run();
      auditScenario(tx, actor, "crisis.scenario_edited", scenario.title, { scenarioId, assetId: id });
      return { id, name };
    },
    { behavior: "immediate" },
  );
}

export function removeAsset(db: Db, actor: Actor, scenarioId: string, expectedRevision: number, assetId: string) {
  db.transaction(
    (tx) => {
      const scenario = editScenario(tx, scenarioId, expectedRevision);
      if (itemsOf(tx, scenarioId).some((i) => ((JSON.parse(i.data) as { attachmentIds?: string[] }).attachmentIds ?? []).includes(assetId)))
        refuse("A report carries that file. Take it off the report first.");
      tx.delete(crisisScenarioAsset).where(and(eq(crisisScenarioAsset.scenarioId, scenarioId), eq(crisisScenarioAsset.id, assetId))).run();
      auditScenario(tx, actor, "crisis.scenario_edited", scenario.title, { scenarioId, removedAsset: assetId });
    },
    { behavior: "immediate" },
  );
}
