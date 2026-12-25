/**
 * The National Registry's commands. Each writes to a shared draft through the same
 * changesets as the World Editor, all at once or not at all, and is refused if the
 * draft could not then be published.
 */
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { adjust, INDICATOR_KEYS, INDICATORS } from "../../lib/crisis/indicators";
import { allocationsOf } from "../../lib/crisis/registry";
import { DATA, id as uuid, type Kind } from "../../lib/crisis/types";
import type { Db } from "../db/client";
import { crisisChange, crisisChangeset, crisisEntity } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import type { Actor } from "../proceedings";
import { applyChangeset, putChange, removeChange, type Reader } from "./changes";
import { refuse } from "./errors";

const delegationId = z.number().int().positive();
const target = { instanceId: z.number().int().positive(), draftId: uuid, expectedRevision: z.number().int().positive() };
const key = z.string().trim().min(1).max(60);
const name = z.string().trim().min(1).max(200);

/** A national package written outside the application. Its keys only tie its own parts together. */
export const NationalPackage = z.strictObject({
  version: z.literal(1),
  profile: z.record(z.string(), z.unknown()).optional(),
  installations: z
    .array(z.strictObject({ key, name, category: name.optional(), latitude: z.number(), longitude: z.number(), condition: z.string().optional(), note: z.string().optional() }))
    .max(200)
    .default([]),
  formations: z.array(z.looseObject({ key, parent: key.optional(), station: key.optional(), installations: z.array(key).max(20).default([]) })).max(500).default([]),
  equipment: z
    .array(z.looseObject({ allocations: z.array(z.strictObject({ formation: key, quantity: z.number() })).max(200).default([]) }))
    .max(500)
    .default([]),
});

export const RegistryCommand = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("record.save"),
    ...target,
    entityId: uuid.optional(),
    kind: z.enum(["national_profile", "formation", "equipment", "geo_feature"]),
    delegationId,
    data: z.record(z.string(), z.unknown()),
    disclosure: z.unknown().optional(),
  }),
  z.strictObject({ type: z.literal("record.retire"), ...target, entityId: uuid }),
  /** A formation and everything under it, without inventory: copying never creates equipment. */
  z.strictObject({ type: z.literal("formation.duplicate"), ...target, entityId: uuid, delegationId, name }),
  /** Structure and parameters only, never briefings or records. */
  z.strictObject({ type: z.literal("profile.duplicate"), ...target, from: delegationId, to: delegationId }),
  /** One indicator, adjusted for several delegations at once. All of them or none. */
  z.strictObject({
    type: z.literal("indicators.adjust"),
    ...target,
    indicator: z.enum(INDICATOR_KEYS),
    op: z.enum(["set", "add", "scale"]),
    amount: z.number(),
    delegationIds: z.array(delegationId).min(1).max(200),
    /** Left empty, the record's advisory stays as it is. */
    advisory: z.string().trim().max(20_000).default(""),
  }),
  z.strictObject({ type: z.literal("package.import"), ...target, delegationId, package: z.unknown() }),
]);
export type RegistryCommand = z.output<typeof RegistryCommand>;

type Row = { id: string; kind: Kind; delegationId: number | null; data: Record<string, unknown>; disclosure: unknown };
type Ref = { instanceId: number; draftId: string };

type Existing = { id: string; data: Record<string, unknown> };
/** The records a national package stands for, for a draft or for a scenario. An existing profile is added to. */
export function nationalRecords(raw: unknown, owner: number, country: string, existing?: Existing): { id: string; kind: Kind; data: Record<string, unknown>; disclosure?: unknown[] }[] {
  const parsed = NationalPackage.safeParse(raw);
  if (!parsed.success) refuse(`The package was not understood: ${parsed.error!.issues[0]!.path.join(".")}: ${parsed.error!.issues[0]!.message}`);
  const pack = parsed.data!;
  const identify = (keys: string[], what: string) => {
    if (new Set(keys).size !== keys.length) refuse(`The package repeats a ${what} key.`);
    const ids = new Map(keys.map((k) => [k, randomUUID()]));
    return (k: string) => ids.get(k) ?? refuse(`The package names a ${what} it does not contain: ${k}.`);
  };
  const site = identify(pack.installations.map((i) => i.key), "installation");
  const unit = identify(pack.formations.map((f) => f.key), "formation");
  return [
    ...(pack.profile ? [{ id: existing?.id ?? randomUUID(), kind: "national_profile" as const, data: { name: country, ...existing?.data, ...pack.profile } }] : []),
    ...pack.installations.map(({ key: k, latitude, longitude, ...rest }) => ({
      id: site(k),
      kind: "geo_feature" as const,
      data: { ...rest, form: "installation", level: "local", layer: "military", geometry: { type: "Point", coordinates: [longitude, latitude] } },
      disclosure: [],
    })),
    ...pack.formations.map(({ key: k, parent, station, installations, ...rest }) => ({
      id: unit(k),
      kind: "formation" as const,
      data: { ...rest, parentId: parent ? unit(parent) : undefined, locationId: station ? site(station) : undefined, installationIds: installations.map(site) },
      disclosure: [],
    })),
    ...pack.equipment.map(({ allocations, ...rest }) => ({
      id: randomUUID(),
      kind: "equipment" as const,
      data: { ...rest, allocations: allocations.map((a) => ({ formationId: unit(a.formation), quantity: a.quantity })) },
      disclosure: [],
    })),
  ];
}

/** The registry as it would be after the draft. */
function drafted(db: Reader, { instanceId, draftId }: Ref): Map<string, Row> {
  const rows = new Map<string, Row>();
  const read = (r: { id: string; kind: Kind; delegationId: number | null; data: string; disclosure: string }) =>
    rows.set(r.id, { id: r.id, kind: r.kind, delegationId: r.delegationId, data: JSON.parse(r.data), disclosure: JSON.parse(r.disclosure) });
  db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), isNull(crisisEntity.retiredAt))).all().forEach(read);
  for (const change of db.select().from(crisisChange).where(and(eq(crisisChange.instanceId, instanceId), eq(crisisChange.changesetId, draftId))).all())
    if (change.op === "retire") rows.delete(change.entityId);
    else read({ ...change, id: change.entityId });
  return rows;
}

const isLive = (db: Reader, instanceId: number, entityId: string) =>
  Boolean(db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), eq(crisisEntity.id, entityId))).get());

function rosterName(db: Reader, id: number) {
  return db.select().from(delegation).where(and(eq(delegation.id, id), isNull(delegation.removedAt))).get()?.name ?? refuse("That delegation is not on the roster.");
}

/** The formation and every formation below it, top first. */
function subtree(rows: Map<string, Row>, rootId: string): Row[] {
  const found = [rows.get(rootId)!];
  const seen = new Set([rootId]);
  for (let i = 0; i < found.length; i++)
    for (const row of rows.values())
      if (row.kind === "formation" && row.data.parentId === found[i]!.id && !seen.has(row.id)) {
        seen.add(row.id);
        found.push(row);
      }
  return found;
}

class Rollback extends Error {}
/** Refuses a draft which publication would refuse, without keeping anything of the attempt. */
function assertPublishable(db: Db, actor: Actor, { instanceId, draftId }: Ref, now: number) {
  try {
    db.transaction((tx) => {
      const set = tx.select().from(crisisChangeset).where(and(eq(crisisChangeset.instanceId, instanceId), eq(crisisChangeset.id, draftId))).get()!;
      if (tx.select().from(crisisChange).where(and(eq(crisisChange.instanceId, instanceId), eq(crisisChange.changesetId, draftId))).get()) applyChangeset(tx, actor, set, now);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

export function registryEdit(db: Db, actor: Actor, command: RegistryCommand, now = Date.now()): void {
  db.transaction(
    (tx) => {
      const { instanceId, draftId } = command;
      const ref = { instanceId, draftId };
      let revision = command.expectedRevision;
      const rows = drafted(tx, ref);

      /** Adds or replaces one record in the draft, keeping its disclosure unless a new one is given. */
      const save = (id: string, kind: Kind, owner: number | null, data: unknown, disclosure?: unknown) => {
        const rules = disclosure ?? rows.get(id)?.disclosure ?? [];
        const op = isLive(tx, instanceId, id) ? "update" : "create";
        putChange(db, actor, instanceId, draftId, revision++, { op, entityId: id, kind, delegationId: owner, data, disclosure: rules });
        rows.set(id, { id, kind, delegationId: owner, data: data as Record<string, unknown>, disclosure: rules });
      };
      const retire = (row: Row) => {
        // Something only the draft holds is simply taken out of it.
        if (!isLive(tx, instanceId, row.id)) removeChange(db, actor, instanceId, draftId, revision++, row.id);
        else putChange(db, actor, instanceId, draftId, revision++, { op: "retire", entityId: row.id, kind: row.kind });
        rows.delete(row.id);
      };
      const record = (id: string) => rows.get(id) ?? refuse("That record does not exist, or has been retired.");
      const profileOf = (owner: number) => [...rows.values()].find((r) => r.kind === "national_profile" && r.delegationId === owner);

      switch (command.type) {
        case "record.save": {
          rosterName(tx, command.delegationId);
          const before = command.entityId ? record(command.entityId) : undefined;
          if (before && (before.kind !== command.kind || before.delegationId !== command.delegationId)) refuse("A record does not change its kind or its owner.");
          if (command.kind === "geo_feature" && (command.data.form !== "installation" || (before && before.data.form !== "installation")))
            refuse("The registry records installations. Draw other features in World Situation.");
          save(command.entityId ?? randomUUID(), command.kind, command.delegationId, command.data, command.disclosure);
          break;
        }
        case "record.retire": {
          const row = record(command.entityId);
          if (row.kind !== "formation" && row.kind !== "equipment" && row.kind !== "national_profile" && row.data.form !== "installation") refuse("That is not a registry record.");
          const gone = row.kind === "formation" ? subtree(rows, row.id) : [row];
          const ids = new Set(gone.map((g) => g.id));
          // Whatever pointed at what is going is released: equipment returns to stock.
          for (const other of [...rows.values()]) {
            if (ids.has(other.id)) continue;
            const d = other.data;
            if (other.kind === "equipment") {
              const held = allocationsOf(d);
              const kept = held.filter((a) => !ids.has(a.formationId));
              if (kept.length !== held.length) save(other.id, other.kind, other.delegationId, { ...d, formationId: undefined, allocations: kept });
            }
            const sites = (d.installationIds as string[] | undefined) ?? [];
            if (other.kind === "formation" && row.kind === "geo_feature" && (d.locationId === row.id || sites.includes(row.id)))
              save(other.id, other.kind, other.delegationId, { ...d, locationId: d.locationId === row.id ? undefined : d.locationId, installationIds: sites.filter((i) => i !== row.id) });
          }
          // Lowest first, so that nothing in the draft is left above an orphan.
          for (const g of gone.reverse()) retire(g);
          break;
        }
        case "formation.duplicate": {
          const root = record(command.entityId);
          if (root.kind !== "formation") refuse("Only a formation is duplicated this way.");
          rosterName(tx, command.delegationId);
          const abroad = command.delegationId !== root.delegationId;
          const copies = new Map<string, string>();
          for (const source of subtree(rows, root.id)) {
            const id = randomUUID();
            copies.set(source.id, id);
            const top = source.id === root.id;
            const data = {
              ...source.data,
              ...(top && { name: command.name }),
              parentId: top ? (abroad ? undefined : source.data.parentId) : copies.get(source.data.parentId as string),
              // Another country's stations, positions and identities are not carried over.
              ...(abroad && { locationId: undefined, installationIds: [], geometry: undefined, heritage: undefined }),
            };
            save(id, "formation", command.delegationId, data, []);
          }
          break;
        }
        case "profile.duplicate": {
          const source = profileOf(command.from) ?? refuse("There is no profile to copy.");
          const country = rosterName(tx, command.to);
          if (profileOf(command.to)) refuse("That delegation already has a national profile.");
          const { government, institutions, echelons, capabilities } = DATA.national_profile.parse(source.data);
          save(randomUUID(), "national_profile", command.to, { name: country, government, institutions, echelons, capabilities }, []);
          break;
        }
        case "indicators.adjust": {
          const indicator = INDICATORS.find((i) => i.key === command.indicator)!;
          for (const owner of new Set(command.delegationIds)) {
            const country = rosterName(tx, owner);
            const existing = [...rows.values()].find((r) => r.kind === indicator.record && r.delegationId === owner);
            const result = adjust(indicator, existing?.data[indicator.key], command.op, command.amount);
            if ("problem" in result) refuse(`${country}: ${result.problem}`);
            const data = { name: country, ...existing?.data, [indicator.key]: (result as { value: number }).value, ...(command.advisory && { advisory: command.advisory }) };
            save(existing?.id ?? randomUUID(), indicator.record, owner, data);
          }
          break;
        }
        case "package.import": {
          const owner = command.delegationId;
          const country = rosterName(tx, owner);
          for (const r of nationalRecords(command.package, owner, country, profileOf(owner))) save(r.id, r.kind, owner, r.data, r.disclosure);
          if (revision === command.expectedRevision) refuse("The package holds nothing.");
          break;
        }
      }
      assertPublishable(db, actor, ref, now);
    },
    { behavior: "immediate" },
  );
}
