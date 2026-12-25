/**
 * The contextual panels: a nation, or one record with what is connected to it.
 * Under a perspective, only what that audience is sent is returned: the same
 * filter as its own screen, and none of the Board's working matter.
 */
import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { WORKSPACE_OF_KIND, type Target } from "../../lib/crisis/directorate";
import { formatIndicator, indicatorsOf, isNationKind } from "../../lib/crisis/indicators";
import type { Viewer } from "../../lib/crisis/visibility";
import type { Db } from "../db/client";
import { crisisAdjudicationDocument, crisisCase, crisisCaseDocument, crisisDocumentLink, crisisEntity, crisisLink, crisisPackage } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import type { Reader } from "./changes";
import { documentRow, documentsOf, versionsOf } from "./documents";
import { CrisisError } from "./errors";
import { deskInstance } from "./publication";
import { worldFor } from "./view";

export type Link = Target & { title: string; detail: string };
export type Panel = {
  title: string;
  kind: string;
  /** Set when an audience other than the Board is being previewed. */
  restricted: boolean;
  facts: [string, string][];
  text: string;
  /** Geographical record to show on the map, if there is one. */
  locate: string | null;
  groups: { label: string; links: Link[] }[];
  workspace: { href: string; label: string } | null;
};

const plain = (kind: string) => kind.replaceAll("_", " ");
const missing = () => new CrisisError("That record no longer exists.", 404);
const nameOf = (data: Record<string, unknown>, kind: string) => String(data.title ?? data.name ?? plain(kind));
const HIDDEN = new Set(["name", "title", "geometry", "body", "note", "briefing", "government", "indicators", "boardNote"]);

function factsOf(kind: string, data: Record<string, unknown>): [string, string][] {
  const figures = isNationKind(kind) ? indicatorsOf(kind).flatMap((i): [string, string][] => (typeof data[i.key] === "number" ? [[i.label, formatIndicator(data[i.key] as number, i.unit)]] : [])) : [];
  const shown = new Set(isNationKind(kind) ? indicatorsOf(kind).map((i) => i.key) : []);
  const other = Object.entries(data).flatMap(([key, value]): [string, string][] => {
    if (HIDDEN.has(key) || shown.has(key) || key.endsWith("Id") || key.endsWith("Ids")) return [];
    const words = typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : Array.isArray(value) && value.length ? `${value.length} recorded` : "";
    const label = key.replace(/([A-Z])/g, " $1").toLowerCase();
    return words ? [[label[0]!.toUpperCase() + label.slice(1), words.length > 200 ? `${words.slice(0, 200)}…` : words]] : [];
  });
  return [...figures, ...other];
}
const textOf = (data: Record<string, unknown>) => ["briefing", "government", "body", "note"].map((k) => data[k]).filter((v): v is string => typeof v === "string" && v !== "").join("\n\n");

type Entity = typeof crisisEntity.$inferSelect;
const entities = (db: Reader, instanceId: number) => db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), isNull(crisisEntity.retiredAt))).orderBy(asc(crisisEntity.id)).all();
const entityLink = (e: Entity): Link => {
  const data = JSON.parse(e.data) as Record<string, unknown>;
  return { type: "record", id: e.id, title: nameOf(data, e.kind), detail: plain(e.kind) };
};
const documentLink = (db: Reader, instanceId: number, documentId: string): Link | null => {
  const d = documentRow(db, instanceId, documentId);
  if (!d || d.submittedVersion === null) return null;
  const v = versionsOf(db, instanceId, d.id).find((x) => x.number === d.submittedVersion)!;
  return { type: "document", id: d.id, title: v.title, detail: `${plain(d.type)}, ${d.status}` };
};
const present = <T>(x: T | null): x is T => x !== null;
const open = (workspace: string, label: string, id?: string) => ({ href: `/crisis/${workspace}${id ? `?open=${id}` : ""}`, label });

const SECTIONS: [string, string[]][] = [
  ["Forces and equipment", ["formation", "equipment"]],
  ["Economy and governance", ["economy", "domestic"]],
  ["Intelligence", ["intelligence", "intel_capability"]],
  ["Space and cyber", ["space_asset", "cyber_system"]],
  ["Places and effects", ["geo_feature", "effect"]],
  ["Publications and developments", ["publication", "adjudication", "development", "diplomatic"]],
];

function nationPanel(db: Reader, instanceId: number | null, delegationId: number, viewer: Viewer | null): Panel {
  const nation = db.select().from(delegation).where(eq(delegation.id, delegationId)).get();
  if (!nation) throw missing();
  const own = instanceId ? entities(db, instanceId).filter((e) => e.delegationId === delegationId) : [];
  const sent = instanceId && viewer ? new Map(worldFor(db, instanceId, viewer).map((i) => [i.id, i])) : null;
  const profile = own.find((e) => e.kind === "national_profile");
  const seen = sent ? (profile && sent.get(profile.id)) : undefined;
  const data = sent ? (seen?.data ?? {}) : profile ? (JSON.parse(profile.data) as Record<string, unknown>) : {};
  const figures = own
    .filter((e) => e.kind === "economy" || e.kind === "domestic")
    .flatMap((e) => factsOf(e.kind, sent ? (sent.get(e.id)?.data ?? {}) : (JSON.parse(e.data) as Record<string, unknown>)).filter(([label]) => label !== "Name"));
  const linkFor = (e: Entity): Link | null => {
    if (!sent) return entityLink(e);
    const item = sent.get(e.id);
    return item ? { type: "record", id: e.id, title: item.title, detail: plain(e.kind) } : null;
  };
  const groups = SECTIONS.map(([label, kinds]) => ({ label, links: own.filter((e) => kinds.includes(e.kind)).map(linkFor).filter(present) }));
  if (!sent && instanceId) {
    groups.push({
      label: "Submissions",
      links: documentsOf(db, instanceId)
        .filter((d) => d.delegationId === delegationId)
        .map((d) => documentLink(db, instanceId, d.id))
        .filter(present),
    });
  }
  return {
    title: nation.name,
    kind: "Nation",
    restricted: sent !== null,
    facts: [...(typeof data.capital === "string" && data.capital ? [["Capital", data.capital] as [string, string]] : []), ...figures],
    text: seen?.text ?? textOf(data),
    locate: null,
    groups: groups.filter((g) => g.links.length),
    workspace: open("nations", "National Registry"),
  };
}

function recordPanel(db: Reader, instanceId: number, id: string, viewer: Viewer | null): Panel {
  const all = entities(db, instanceId);
  const e = all.find((x) => x.id === id);
  if (!e) throw missing();
  const sent = viewer ? new Map(worldFor(db, instanceId, viewer).map((i) => [i.id, i])) : null;
  const item = sent?.get(id);
  // Nothing an audience is not sent may show that it exists.
  if (sent && !item) throw missing();
  const data = sent ? (item!.data ?? {}) : (JSON.parse(e.data) as Record<string, unknown>);
  const links = db.select().from(crisisLink).where(and(eq(crisisLink.instanceId, instanceId), or(eq(crisisLink.fromId, id), eq(crisisLink.toId, id)))).all();
  const connected = new Set(links.map((l) => (l.fromId === id ? l.toId : l.fromId)));
  const related = all.filter((x) => connected.has(x.id) && (!sent || sent.has(x.id))).map((x) => ({ ...entityLink(x), ...(sent && { title: sent.get(x.id)!.title }) }));
  const nation = e.delegationId === null || sent ? undefined : db.select().from(delegation).where(eq(delegation.id, e.delegationId)).get();
  const answered = sent ? [] : db.select().from(crisisAdjudicationDocument).where(and(eq(crisisAdjudicationDocument.instanceId, instanceId), eq(crisisAdjudicationDocument.adjudicationId, id))).all();
  const locate = data.geometry ? id : ((data.locationId as string | undefined) ?? (data.locationIds as string[] | undefined)?.[0] ?? null);
  const workspace = WORKSPACE_OF_KIND[e.kind];
  return {
    title: item?.title ?? nameOf(data, e.kind),
    kind: plain(e.kind),
    restricted: sent !== null,
    facts: [...(sent && item!.level !== "full" ? [["Disclosure", item!.level] as [string, string]] : []), ...factsOf(e.kind, data), ...(sent ? [] : [["Disclosure rules", String((JSON.parse(e.disclosure) as unknown[]).length)] as [string, string]])],
    text: item?.text ?? textOf(data),
    locate: locate && (!sent || sent.has(locate)) ? locate : null,
    groups: [
      { label: "Nation", links: nation ? [{ type: "nation" as const, id: String(nation.id), title: nation.name, detail: "Delegation" }] : [] },
      { label: "Connected records", links: related },
      { label: "Submissions answered", links: answered.map((a) => documentLink(db, instanceId, a.documentId)).filter(present) },
    ].filter((g) => g.links.length),
    workspace: workspace ? open(workspace, "Open its workspace") : null,
  };
}

function documentPanel(db: Reader, instanceId: number, id: string): Panel {
  const d = documentRow(db, instanceId, id);
  const summary = d && documentLink(db, instanceId, id);
  if (!d || !summary) throw missing();
  const nation = db.select().from(delegation).where(eq(delegation.id, d.delegationId)).get()!;
  const filed = db.select().from(crisisCaseDocument).where(and(eq(crisisCaseDocument.instanceId, instanceId), eq(crisisCaseDocument.documentId, id))).get();
  const file = filed && db.select().from(crisisCase).where(and(eq(crisisCase.instanceId, instanceId), eq(crisisCase.id, filed.caseId))).get();
  const linked = db.select().from(crisisDocumentLink).where(and(eq(crisisDocumentLink.instanceId, instanceId), or(eq(crisisDocumentLink.fromId, id), eq(crisisDocumentLink.toId, id)))).all();
  return {
    title: summary.title,
    kind: plain(d.type),
    restricted: false,
    facts: [["Status", d.status], ["Attribution", d.attribution], ...(d.pseudonym ? [["Pseudonym", d.pseudonym] as [string, string]] : [])],
    text: "",
    locate: null,
    groups: [
      { label: "Author (confidential)", links: [{ type: "nation" as const, id: String(nation.id), title: nation.name, detail: "Delegation" }] },
      { label: "Case file", links: file ? [{ type: "case" as const, id: file.id, title: file.title, detail: file.adjudicationId ? "decided" : "open" }] : [] },
      { label: "Recorded connections", links: linked.map((l) => documentLink(db, instanceId, l.fromId === id ? l.toId : l.fromId)).filter(present) },
    ].filter((g) => g.links.length),
    workspace: open(d.type === "agreement" ? "diplomacy" : "submissions", d.type === "agreement" ? "Open Diplomacy" : "Open Collation"),
  };
}

function casePanel(db: Reader, instanceId: number, id: string): Panel {
  const file = db.select().from(crisisCase).where(and(eq(crisisCase.instanceId, instanceId), eq(crisisCase.id, id))).get();
  if (!file) throw missing();
  const members = db.select().from(crisisCaseDocument).where(and(eq(crisisCaseDocument.instanceId, instanceId), eq(crisisCaseDocument.caseId, id))).all();
  const decision = file.adjudicationId ? db.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, instanceId), inArray(crisisEntity.id, [file.adjudicationId]))).get() : undefined;
  return {
    title: file.title,
    kind: "Case file",
    restricted: false,
    facts: [["State", decision ? "Decided" : "Open"], ["Last worked on by", file.updatedBy]],
    text: "",
    locate: null,
    groups: [
      { label: "Submissions", links: members.map((m) => documentLink(db, instanceId, m.documentId)).filter(present) },
      { label: "Decision", links: decision ? [entityLink(decision)] : [] },
    ].filter((g) => g.links.length),
    workspace: open("adjudication", "Open in Adjudication", id),
  };
}

function packagePanel(db: Reader, instanceId: number, id: string): Panel {
  const p = db.select().from(crisisPackage).where(and(eq(crisisPackage.instanceId, instanceId), eq(crisisPackage.id, id))).orderBy(desc(crisisPackage.createdAt)).get();
  if (!p) throw missing();
  return {
    title: p.title,
    kind: "Publication package",
    restricted: false,
    facts: [["State", p.status], ["Prepared by", p.createdBy], ...(p.publishedBy ? [["Published by", p.publishedBy] as [string, string]] : [])],
    text: "",
    locate: null,
    groups: [],
    workspace: open("publications", "Open on the Publication Desk", id),
  };
}

export function inspect(db: Db, target: Target, viewer: Viewer | null = null): Panel {
  return db.transaction((tx) => {
    const c = deskInstance(tx);
    if (target.type === "nation") return nationPanel(tx, c?.id ?? null, Number(target.id), viewer);
    if (!c) throw missing();
    if (target.type === "record") return recordPanel(tx, c.id, target.id, viewer);
    // Working files and submissions are the Board's: no audience preview holds them.
    if (viewer) throw missing();
    if (target.type === "document") return documentPanel(tx, c.id, target.id);
    return target.type === "case" ? casePanel(tx, c.id, target.id) : packagePanel(tx, c.id, target.id);
  });
}
