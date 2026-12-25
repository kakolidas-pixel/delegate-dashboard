/**
 * The Board's side of documents and diplomacy. Publication builds a new world
 * object from a press release, naming only what its attribution allows. Nothing
 * here sends anything outside the application.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { TYPE_LABELS, type BoardCommand, type BoardDesk } from "../../lib/crisis/documents";
import { simulationTime } from "../../lib/crisis/clocks";
import { plainText, type RichText } from "../../lib/crisis/richtext";
import type { Db } from "../db/client";
import { crisisEntity, crisisIntelShare, crisisRelease, crisisResponse } from "../db/crisis-schema";
import type { Actor } from "../proceedings";
import { audit, commitChangeset, createChangeset, putChange, theInstance, type ChangeInput, type Tx } from "./changes";
import { addEvent, documentRow, documentsOf, documentView, metaOf, roster, shareView, versionsOf, versionView } from "./documents";
import { editorPage } from "./editor";
import { refuse } from "./errors";

const openInstance = (tx: Tx, instanceId: number) => {
  const c = theInstance(tx, instanceId);
  if (c.status === "concluded") refuse("That crisis has concluded. Its record is closed.");
  return c;
};

/** One change, published at once, through the same draft-and-commit path as every other change. */
export function change(db: Db, actor: Actor, instanceId: number, title: string, input: ChangeInput, now: number) {
  const draft = createChangeset(db, actor, instanceId, { title, basis: "preparation" }, now);
  const entityId = putChange(db, actor, instanceId, draft, 1, input);
  commitChangeset(db, actor, instanceId, draft, 2, now);
  return entityId;
}

function submitted(tx: Tx, instanceId: number, documentId: string) {
  const row = documentRow(tx, instanceId, documentId);
  if (!row?.submittedVersion) return refuse("That document has not been submitted.", 404);
  const version = versionsOf(tx, instanceId, documentId).find((v) => v.number === row.submittedVersion)!;
  return { row, version };
}

export function boardCommand(db: Db, actor: Actor, instanceId: number, command: BoardCommand, now = Date.now()) {
  db.transaction(
    (tx) => {
      const c = openInstance(tx, instanceId);
      switch (command.type) {
        case "publish": {
          const { row, version } = submitted(tx, instanceId, command.documentId);
          if (row.type !== "press_release") refuse("Only a press release is published this way.");
          if (row.status === "withdrawn") refuse("That release has been withdrawn.");
          if (command.version !== version.number) refuse("A newer version has been submitted. Read it before publishing.", 409);
          const meta = metaOf(version);
          const view = versionView(tx, row, version);
          if (!view.intact) refuse("This version does not match what was confirmed.");
          if (meta.partyIds.length && !view.complete) refuse("A joint signatory has withdrawn consent. This release cannot be published as it stands.");
          const places = new Set(
            tx.select({ id: crisisEntity.id }).from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), eq(crisisEntity.kind, "geo_feature"), isNull(crisisEntity.retiredAt))).all().map((e) => e.id),
          );
          if (command.locationIds.some((x) => !meta.locationIds.includes(x) || !places.has(x))) refuse("Choose among the places the release names which still exist.");
          const signatories = view.signatures.filter((s) => !s.withdrawn).map((s) => s.name);
          const byline = meta.attribution === "anonymous" ? "Anonymous" : meta.attribution === "pseudonymous" ? meta.pseudonym : signatories.join(", ");
          // Built field by field: nothing else of the submission goes with it, and no delegation is named on the object.
          const entityId = change(
            db,
            actor,
            instanceId,
            "Press release publication",
            {
              op: "create",
              entityId: randomUUID(),
              kind: "publication",
              delegationId: null,
              data: { category: "claim", title: version.title.trim(), body: plainText(JSON.parse(version.body) as RichText), byline, locationIds: command.locationIds, datedAt: Math.round(simulationTime(c, now)) },
              disclosure: [{ audience: command.audience, delegations: [], level: "full" }],
            },
            now,
          );
          tx.insert(crisisRelease).values({ instanceId, documentId: row.id, version: version.number, entityId }).run();
          audit(tx, actor, instanceId, "crisis.release_published", `crisis_document:${row.id}`, { entityId, version: version.number, audience: command.audience });
          return;
        }
        case "respond": {
          const { row } = submitted(tx, instanceId, command.documentId);
          if (row.type !== "communique") refuse(`A ${TYPE_LABELS[row.type].toLowerCase()} takes no response.`);
          tx.insert(crisisResponse).values({ instanceId, id: randomUUID(), documentId: row.id, fromName: command.fromName, body: command.body, respondedBy: actor.name, at: now }).run();
          audit(tx, actor, instanceId, "crisis.response_sent", `crisis_document:${row.id}`, { from: command.fromName });
          return;
        }
        case "terminate": {
          const { row, version } = submitted(tx, instanceId, command.documentId);
          if (row.type !== "agreement") refuse("Only an agreement is terminated.");
          if (documentView(tx, row, null)!.status === "terminated") refuse("It has already been terminated.");
          addEvent(tx, instanceId, row.id, { type: "terminated", version: version.number, reason: command.reason }, now);
          audit(tx, actor, instanceId, "crisis.agreement_terminated", `crisis_document:${row.id}`, { reason: command.reason });
          return;
        }
        case "record.save": {
          const data = command.data as { title?: string; name?: string };
          change(
            db,
            actor,
            instanceId,
            command.kind === "diplomatic" ? "Diplomatic record" : "External actor",
            { op: command.entityId ? "update" : "create", entityId: command.entityId, kind: command.kind, data, disclosure: command.disclosure },
            now,
          );
          return;
        }
        case "record.retire": {
          const found = tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), eq(crisisEntity.id, command.entityId))).get();
          if (!found || (found.kind !== "diplomatic" && found.kind !== "external_actor")) refuse("That record does not exist.", 404);
          change(db, actor, instanceId, "Record retired", { op: "retire", entityId: command.entityId, kind: found!.kind }, now);
          return;
        }
      }
    },
    { behavior: "immediate" },
  );
}

export function boardDesk(db: Db): BoardDesk {
  const { instanceId } = editorPage(db);
  if (!instanceId) return { instanceId: null, documents: [], records: [], delegations: [], places: [], shares: [] };
  return db.transaction((tx) => {
    const entities = tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), isNull(crisisEntity.retiredAt))).orderBy(asc(crisisEntity.id)).all();
    const live = new Set(entities.map((e) => e.id));
    const releases = tx.select().from(crisisRelease).where(eq(crisisRelease.instanceId, instanceId)).all();
    return {
      instanceId,
      documents: documentsOf(tx, instanceId).flatMap((row) => {
        const view = documentView(tx, row, null);
        return view ? [{ ...view, releases: releases.filter((r) => r.documentId === row.id).map((r) => ({ entityId: r.entityId, version: r.version, live: live.has(r.entityId) })) }] : [];
      }),
      records: entities.flatMap((e) =>
        e.kind === "diplomatic" || e.kind === "external_actor" ? [{ id: e.id, kind: e.kind, data: JSON.parse(e.data) as Record<string, unknown>, disclosure: JSON.parse(e.disclosure) as unknown[] }] : [],
      ),
      delegations: roster(tx).map(({ id, name }) => ({ id, name })),
      places: entities.filter((e) => e.kind === "geo_feature").map((e) => ({ id: e.id, name: String((JSON.parse(e.data) as { name: string }).name) })),
      shares: tx.select().from(crisisIntelShare).where(eq(crisisIntelShare.instanceId, instanceId)).orderBy(desc(crisisIntelShare.at)).all().map((s) => shareView(tx, s)),
    };
  });
}
