/**
 * Whether a scenario can be activated as written. Each rule is checked item by
 * item so that it can be found; then, if nothing is wrong, the whole scenario is
 * really activated inside a transaction that is thrown away, so that validation
 * cannot pass what activation would refuse.
 */
import { asc, eq, isNull } from "drizzle-orm";
import { registryProblem } from "../../lib/crisis/registry";
import { HOLDABLE, type Issue, type Validation } from "../../lib/crisis/scenario";
import { references, SINGLE_KINDS, type Disclosure, type Kind } from "../../lib/crisis/types";
import type { Item } from "../../lib/crisis/views";
import type { Viewer } from "../../lib/crisis/visibility";
import type { Db } from "../db/client";
import { crisisPackage } from "../db/crisis-schema";
import { delegation, ebUser } from "../db/schema";
import type { Actor } from "../proceedings";
import { checkContent, type Reader, type Tx } from "./changes";
import { CrisisError } from "./errors";
import { instantiate, snapshotOf, timelineOf, type Snapshot, type SnapshotItem } from "./instantiate";
import { validatePackage } from "./publication";
import { assetBytes } from "./scenario-assets";
import { boardWorld, worldFor } from "./view";

const TRIAL_ACTOR = (db: Reader): Actor => {
  // Any chair's identifier satisfies the foreign key; the trial is never kept.
  return { id: db.select({ id: ebUser.id }).from(ebUser).orderBy(asc(ebUser.id)).get()!.id, name: "Validation" };
};

class Rollback extends Error {}

const titleOf = (i: SnapshotItem) => String(i.data.title ?? i.data.name ?? i.kind);

/** Activates the scenario as a trial, reads what it is asked to, and keeps nothing. Null if it could not. */
function trial<T>(db: Db | Tx, snapshot: Snapshot, now: number, read: (tx: Tx, instanceId: number) => T): { value: T } | { problem: string } {
  let value: T | undefined;
  try {
    db.transaction((tx) => {
      const start = { mode: "rehearsal" as const, simulationStart: snapshot.config.simulationStart ?? now, rate: snapshot.config.clockRate, running: false, trial: true };
      value = read(tx, instantiate(tx, TRIAL_ACTOR(tx), snapshot, start, now));
      throw new Rollback();
    });
  } catch (error) {
    if (error instanceof Rollback) return { value: value as T };
    if (error instanceof CrisisError) return { problem: error.message };
    throw error;
  }
  return { value: value as T };
}

/** Long enough to be a sentence, so that a stray word is not taken for a leak. */
const SECRET_LENGTH = 16;

export function validateScenario(db: Db | Tx, scenarioId: string, now = Date.now()): Validation {
  const snapshot = snapshotOf(db, scenarioId);
  const { items } = snapshot;
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const error = (area: Issue["area"], message: string, item?: SnapshotItem) => errors.push({ area, message: item ? `${titleOf(item)}: ${message}` : message, itemId: item?.id });
  const warn = (area: Issue["area"], message: string, item?: SnapshotItem) => warnings.push({ area, message: item ? `${titleOf(item)}: ${message}` : message, itemId: item?.id });

  const byId = new Map(items.map((i) => [i.id, i]));
  const timeline = timelineOf(items);
  const releasedBy = new Map<string, string[]>();
  for (const e of timeline) for (const itemId of e.releases) releasedBy.set(itemId, [...(releasedBy.get(itemId) ?? []), e.id]);
  const assets = new Map(snapshot.assets.map((a) => [a.id, a]));

  for (const asset of snapshot.assets) if (!assetBytes(asset)) error("assets", `The file “${asset.name}” is missing or no longer matches what was added.`);

  const singles = new Set<string>();
  for (const item of items) {
    try {
      checkContent(db, item.kind, item.delegationId, item.data, item.disclosure);
    } catch (e) {
      if (!(e instanceof CrisisError)) throw e;
      error("items", e.message, item);
    }
    if (SINGLE_KINDS.includes(item.kind)) {
      const key = `${item.kind}:${item.delegationId}`;
      if (singles.has(key)) error("items", `that delegation already has ${item.kind.replace("_", " ")} in this scenario.`, item);
      singles.add(key);
    }
    for (const ref of references(item.kind, item.data)) {
      const target = byId.get(ref.to);
      if (!target) error("references", `refers to something (${ref.relation.replace("_", " ")}) which is not in the scenario.`, item);
      else if (!ref.kinds.includes(target.kind)) error("references", `“${titleOf(target)}” is the wrong sort of record to refer to here.`, item);
      else if (releasedBy.has(target.id) && !releasedBy.get(item.id)?.some((e) => releasedBy.get(target.id)!.includes(e)))
        error("references", `refers to “${titleOf(target)}”, which does not exist until an event publishes it. Hold both under that event, or remove the reference.`, item);
    }
    for (const file of (item.data.attachmentIds as string[] | undefined) ?? []) if (!assets.has(file)) error("assets", "names a file which the scenario does not hold.", item);
  }

  const problem = registryProblem(items);
  if (problem) error("hierarchy", problem);

  for (const [itemId, events] of releasedBy) {
    const item = byId.get(itemId);
    if (!item) for (const e of events) error("references", "releases something which is not in the scenario.", byId.get(e));
    else {
      if (!HOLDABLE.includes(item.kind)) error("schedule", `a ${item.kind.replace("_", " ")} cannot be held back for an event.`, item);
      if (events.length > 1) error("schedule", "is released by more than one event. It can be published once.", item);
      if (!(item.disclosure as Disclosure[]).length) warn("confidentiality", "is released by an event but no one but the Board would receive it. Add a disclosure rule.", item);
    }
  }

  confidentiality(items, error, warn);

  const start = snapshot.config.simulationStart;
  if (start === null) warn("schedule", "No simulation start time is set.");
  for (const e of timeline) {
    const event = byId.get(e.id);
    if (e.trigger === "simulation_time" && start !== null && e.at! <= start) warn("schedule", "falls at or before the simulation start, so it is due at once.", event);
    if (e.trigger === "conference_time" && e.at! <= now) warn("schedule", "is set for a conference time which has passed.", event);
    if ((e.trigger === "simulation_time" || e.trigger === "conference_time") && !e.at) error("schedule", "has no time.", event);
    if (e.trigger === "conditional" && !e.condition.trim()) error("schedule", "has no condition.", event);
    if (!e.releases.length) warn("schedule", "publishes nothing by itself. It is listed for the Board to plan.", event);
    if (!e.enabled) warn("schedule", "is disabled.", event);
  }
  for (const thread of snapshot.narrative.threads)
    for (const branch of thread.branches)
      for (const eventId of branch.eventIds) if (byId.get(eventId)?.kind !== "event") error("references", `The branch “${thread.title}: ${branch.title}” names an event which is not in the scenario.`);

  const profiled = new Set(items.filter((i) => i.kind === "national_profile").map((i) => i.delegationId));
  const without = db.select().from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.name)).all().filter((d) => !profiled.has(d.id));
  if (without.length) warn("coverage", `No national profile: ${without.map((d) => d.name).join(", ")}.`);

  if (!errors.length) {
    const result = trial(db, snapshot, now, (tx, instanceId) =>
      tx.select().from(crisisPackage).where(eq(crisisPackage.instanceId, instanceId)).all().map((p) => ({ title: p.title, ...validatePackage(tx, p, now) })),
    );
    if ("problem" in result) error("items", result.problem);
    else
      // Each event's release is tried on the opening world alone: one may need another to have happened.
      for (const p of result.value) for (const message of p.errors) warn("schedule", `${p.title}: as the world opens, this could not be published. ${message}`);
  }
  return { errors, warnings };
}

/** Board-only matter that a disclosure rule or a published text would give away. */
function confidentiality(items: SnapshotItem[], error: (area: Issue["area"], message: string, item?: SnapshotItem) => void, warn: (area: Issue["area"], message: string, item?: SnapshotItem) => void) {
  const fold = (text: string) => text.toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
  const secrets = items.flatMap((i) => (typeof i.data.boardNote === "string" && fold(i.data.boardNote).length >= SECRET_LENGTH ? [{ from: i, text: fold(i.data.boardNote) }] : []));
  const sentFields = ["title", "name", "body", "marquee", "standfirst", "byline", "advisory", "briefing", "note", "correction"];

  for (const item of items) {
    const rules = (item.disclosure as Disclosure[]).filter((r) => r.level !== "withheld");
    if (!rules.length) continue;
    const others = (r: Disclosure) => !(r.audience === "selected" && r.delegations.length === 1 && r.delegations[0] === item.delegationId);
    const full = rules.filter((r) => r.level === "full" && others(r));
    const written = rules.flatMap((r) => (r.shown ? [r.shown.title, r.shown.text ?? "", r.shown.report?.source ?? ""] : []));
    if (full.length) written.push(...sentFields.map((k) => item.data[k]).filter((v): v is string => typeof v === "string"));
    for (const secret of secrets)
      if (written.some((text) => fold(text).includes(secret.text))) error("confidentiality", `would send the Board's private note on “${titleOf(secret.from)}” to a reader.`, item);

    if (item.kind === "national_profile" && full.length && String(item.data.briefing ?? "").trim())
      error("confidentiality", "a full disclosure to others would send this country's confidential briefing. Use a redacted version.", item);
    if (item.kind === "intelligence" && item.data.standing === "fact" && full.some((r) => r.audience === "public"))
      warn("confidentiality", "tells the public what is actually so in the fiction.", item);
    if (full.length && (item.kind === "publication" || item.kind === "intelligence"))
      for (const ref of references(item.kind as Kind, item.data)) {
        const target = items.find((i) => i.id === ref.to);
        if (target && full.some((r) => r.audience === "public") && !(target.disclosure as Disclosure[]).some((r) => r.audience === "public" && r.level !== "withheld"))
          warn("confidentiality", `refers to “${titleOf(target)}”, which the public is not given. The reference is left out of what they receive.`, item);
      }
  }
}

/** The opening world as one audience would receive it, or the Board's own sight with no viewer. Events' releases are not yet in it. */
export function previewScenario(db: Db, scenarioId: string, viewer: Viewer | null, now = Date.now()): { items: Item[]; problem: string | null } {
  const result = trial(db, snapshotOf(db, scenarioId), now, (tx, instanceId) => (viewer ? worldFor(tx, instanceId, viewer, now) : boardWorld(tx, instanceId)));
  return "problem" in result ? { items: [], problem: result.problem } : { items: result.value, problem: null };
}
