/** One search across the Board's whole holding. Never offered to any other audience. */
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Hit } from "../../lib/crisis/directorate";
import type { Db } from "../db/client";
import { crisisCase, crisisEntity, crisisPackage, crisisSchedule } from "../db/crisis-schema";
import { delegation } from "../db/schema";
import { documentsOf, versionsOf } from "./documents";
import { deskInstance } from "./publication";

export const SEARCH_LIMIT = 30;
const words = (value: unknown): string =>
  typeof value === "string" ? value : Array.isArray(value) ? value.map(words).join(" ") : value && typeof value === "object" ? Object.entries(value).map(([k, v]) => (k === "geometry" || k === "type" || k.endsWith("Id") || k.endsWith("Ids") ? "" : words(v))).join(" ") : "";
const plain = (kind: string) => kind.replaceAll("_", " ");

export function search(db: Db, query: string): Hit[] {
  const needle = query.trim().toLocaleLowerCase("en");
  if (needle.length < 2) return [];
  return db.transaction((tx) => {
    const found: (Hit & { rank: number })[] = [];
    const offer = (hit: Hit, body = "") => {
      const title = hit.title.toLocaleLowerCase("en");
      const rank = title.startsWith(needle) ? 0 : title.includes(needle) ? 1 : body.toLocaleLowerCase("en").includes(needle) ? 2 : null;
      if (rank !== null) found.push({ ...hit, rank });
    };
    const nations = tx.select().from(delegation).where(isNull(delegation.removedAt)).orderBy(asc(delegation.name)).all();
    const nationName = new Map(nations.map((d) => [d.id, d.name]));
    for (const d of nations) offer({ type: "nation", id: String(d.id), title: d.name, detail: "Delegation" }, d.code ?? "");

    const c = deskInstance(tx);
    if (c) {
      for (const e of tx.select().from(crisisEntity).where(and(eq(crisisEntity.instanceId, c.id), isNull(crisisEntity.retiredAt))).all()) {
        const data = JSON.parse(e.data) as Record<string, unknown>;
        const owner = e.delegationId === null ? "" : (nationName.get(e.delegationId) ?? "");
        offer({ type: "record", id: e.id, title: String(data.title ?? data.name ?? plain(e.kind)), detail: [plain(e.kind), owner].filter(Boolean).join(", ") }, words(data));
      }
      for (const d of documentsOf(tx, c.id)) {
        // A delegation's unsubmitted draft is its own business.
        if (d.submittedVersion === null) continue;
        const v = versionsOf(tx, c.id, d.id).find((x) => x.number === d.submittedVersion)!;
        offer({ type: "document", id: d.id, title: v.title, detail: `${plain(d.type)}, ${nationName.get(d.delegationId) ?? "removed delegation"}, ${d.status}` }, words(JSON.parse(v.body)));
      }
      for (const f of tx.select().from(crisisCase).where(eq(crisisCase.instanceId, c.id)).all()) offer({ type: "case", id: f.id, title: f.title, detail: f.adjudicationId ? "Case file, decided" : "Case file, open" });
      for (const p of tx.select().from(crisisPackage).where(eq(crisisPackage.instanceId, c.id)).all()) if (p.status !== "discarded") offer({ type: "package", id: p.id, title: p.title, detail: `Publication package, ${p.status}` });
      for (const s of tx.select().from(crisisSchedule).where(eq(crisisSchedule.instanceId, c.id)).all()) offer({ type: "package", id: s.packageId, title: s.title, detail: `Scheduled event, ${s.status}` });
    }
    return found
      .sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, "en"))
      .slice(0, SEARCH_LIMIT)
      .map(({ type, id, title, detail }) => ({ type, id, title, detail }));
  });
}
