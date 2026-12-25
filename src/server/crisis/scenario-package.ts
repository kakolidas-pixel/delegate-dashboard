/**
 * Portable scenarios. Export names delegations by roster code and carries the
 * files; it reads only scenario tables, so no account, access code, session or
 * live record can be in it. Import always makes a new scenario.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { PACKAGE_FORMAT, ScenarioPackage, SCENARIO_KINDS, MAX_SCENARIO_ASSETS_BYTES } from "../../lib/crisis/scenario";
import type { Disclosure } from "../../lib/crisis/types";
import type { Db } from "../db/client";
import { crisisAttachment, crisisScenario, crisisScenarioAsset, crisisScenarioItem } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import { sha256Of } from "../documents/storage";
import type { Actor } from "../proceedings";
import { MAX_ATTACHMENT, safeName, typeOf } from "./attachments";
import { checkContent } from "./changes";
import { refuse } from "./errors";
import { snapshotOf } from "./instantiate";
import { assetBytes, writeAsset } from "./scenario-assets";
import { auditScenario, scenarioOf } from "./scenarios";

type Data = Record<string, unknown>;
/** The fields of a record that name delegations. */
const DELEGATION_LISTS = ["parties", "accessIds"] as const;
const mapData = (data: Data, to: (value: never) => unknown): Data => {
  const out = { ...data };
  for (const key of DELEGATION_LISTS) if (Array.isArray(out[key])) out[key] = (out[key] as never[]).map(to);
  return out;
};

export function exportScenario(db: Db, actor: Actor, scenarioId: string): ScenarioPackage {
  return db.transaction((tx) => {
    const scenario = scenarioOf(tx, scenarioId);
    const snapshot = snapshotOf(tx, scenarioId);
    const roster = new Map(tx.select().from(delegation).all().map((d) => [d.id, d]));
    const used = new Map<string, string>();
    const code = (delegationId: number) => {
      const d = roster.get(delegationId) ?? refuse("The scenario names a delegation which is not known.");
      used.set(d!.code, d!.name);
      return d!.code;
    };
    const items = snapshot.items.map((i) => ({
      id: i.id,
      kind: i.kind,
      delegation: i.delegationId === null ? null : code(i.delegationId),
      data: mapData(i.data, code),
      disclosure: (i.disclosure as Disclosure[]).map((r) => ({ ...r, delegations: r.delegations.map(code) })),
    }));
    const assets = snapshot.assets.map((a) => ({ ...a, base64: (assetBytes(a) ?? refuse(`The file “${a.name}” is missing or damaged. Remove it or add it again before exporting.`)).toString("base64") }));
    auditScenario(tx, actor, "crisis.scenario_exported", scenario.title, { scenarioId });
    return {
      format: PACKAGE_FORMAT,
      version: 1,
      title: scenario.title,
      description: scenario.description,
      config: snapshot.config,
      narrative: snapshot.narrative,
      delegations: [...used].map(([c, name]) => ({ code: c, name })),
      items,
      assets,
    };
  });
}

/** `delegationMap` gives, for a code in the package, the code on this roster to use instead. */
export function importScenario(db: Db, actor: Actor, raw: unknown, delegationMap: Record<string, string> = {}, now = Date.now()): string {
  const parsed = ScenarioPackage.safeParse(raw);
  if (!parsed.success) refuse(`This is not a scenario package which can be read: ${parsed.error!.issues[0]!.path.join(".")}: ${parsed.error!.issues[0]!.message}`);
  const pack = parsed.data!;
  if (new Set(pack.items.map((i) => i.id)).size !== pack.items.length) refuse("The package repeats an item identifier.");
  if (new Set(pack.assets.map((a) => a.id)).size !== pack.assets.length) refuse("The package repeats a file identifier.");

  return db.transaction(
    (tx) => {
      const roster = new Map(tx.select().from(delegation).all().filter((d) => !d.removedAt).map((d) => [d.code, d.id]));
      const unknown = pack.delegations.map((d) => d.code).filter((c) => !roster.has(delegationMap[c] ?? c));
      if (unknown.length) refuse(`This roster has no delegation with the code ${unknown.join(", ")}. Add them to the Delegation Register or say which to use instead.`);
      const local = (c: string) => roster.get(delegationMap[c] ?? c) ?? refuse(`The package uses the code ${c} without declaring it.`);
      const scenarioId = randomUUID();
      tx.insert(crisisScenario)
        .values({ id: scenarioId, title: pack.title, description: pack.description, config: JSON.stringify(pack.config), narrative: JSON.stringify(pack.narrative), createdBy: actor.name, createdAt: now })
        .run();

      // A file keeps its identifier unless this server already holds a different one under it.
      const renamed = new Map<string, string>();
      const files: { id: string; data: Buffer }[] = [];
      let total = 0;
      for (const asset of pack.assets) {
        const data = Buffer.from(asset.base64, "base64");
        if (data.length !== asset.size || sha256Of(data) !== asset.sha256) refuse(`The file “${asset.name}” is damaged.`);
        if (data.length > MAX_ATTACHMENT || (total += data.length) > MAX_SCENARIO_ASSETS_BYTES) refuse("The package holds more than a scenario may.");
        const mime = typeOf(data);
        const taken = [
          ...tx.select({ sha256: crisisScenarioAsset.sha256 }).from(crisisScenarioAsset).where(eq(crisisScenarioAsset.id, asset.id)).all(),
          ...tx.select({ sha256: crisisAttachment.sha256 }).from(crisisAttachment).where(eq(crisisAttachment.id, asset.id)).all(),
        ].some((row) => row.sha256 !== asset.sha256);
        const id = taken ? randomUUID() : asset.id;
        renamed.set(asset.id, id);
        files.push({ id, data });
        tx.insert(crisisScenarioAsset).values({ scenarioId, id, name: safeName(asset.name), mime, size: data.length, sha256: asset.sha256, addedBy: actor.name, addedAt: now }).run();
      }

      for (const item of pack.items) {
        if (!SCENARIO_KINDS.includes(item.kind)) refuse("The package holds a sort of record which a scenario does not.");
        const data = mapData(item.data, local);
        if (Array.isArray(data.attachmentIds)) data.attachmentIds = (data.attachmentIds as string[]).map((a) => renamed.get(a) ?? a);
        const disclosure = item.disclosure.map((r) => ({ ...r, delegations: ((r.delegations ?? []) as string[]).map(local) }));
        const content = checkContent(tx, item.kind, item.delegation === null ? null : local(item.delegation), data, disclosure);
        tx.insert(crisisScenarioItem)
          .values({ scenarioId, id: item.id, kind: item.kind, delegationId: content.delegationId, data: JSON.stringify(content.data), disclosure: JSON.stringify(content.disclosure) })
          .run();
      }
      // Written last: a refusal above leaves nothing on disk.
      for (const file of files) writeAsset(file.id, file.data);
      auditScenario(tx, actor, "crisis.scenario_imported", pack.title, { scenarioId, items: pack.items.length });
      return scenarioId;
    },
    { behavior: "immediate" },
  );
}
