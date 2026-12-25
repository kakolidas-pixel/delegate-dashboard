/**
 * The War Cabinet's state: the delegation's view, its desk, and what is new to it.
 * Notifications are worked out from those two, already filtered, so one cannot
 * mention anything the delegation was not given. Only read marks are stored.
 */
import { createHash } from "node:crypto";
import { and, eq, max } from "drizzle-orm";
import { OUTCOMES } from "../../lib/crisis/adjudication";
import { TYPE_LABELS, type DelegateDesk } from "../../lib/crisis/documents";
import { NEEDS_ACTION, type Notice } from "../../lib/crisis/notices";
import type { CabinetView, Item } from "../../lib/crisis/views";
import type { Db } from "../db/client";
import { crisisNoticeRead, crisisRevision } from "../db/crisis-schema";
import type { Reader } from "./changes";
import { delegateDesk, type Author } from "./documents";
import { instanceFor } from "./instance";
import { cabinetView } from "./view";

export type CabinetState = { view: CabinetView; desk: DelegateDesk; notices: Notice[] };

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const RELEASED: readonly Item["kind"][] = ["publication", "intelligence", "development"];

function noticesOf(db: Reader, instanceId: number, view: CabinetView, desk: DelegateDesk): Omit<Notice, "unread">[] {
  const out: Omit<Notice, "unread">[] = [];
  const titles = new Map(desk.documents.map((d) => [d.id, d.versions.at(-1)!.title || `Untitled ${TYPE_LABELS[d.type].toLowerCase()}`]));
  const about = (documentId: string) => titles.get(documentId) ?? "Your document";

  for (const c of desk.clarifications)
    if (c.answer === null) out.push({ key: `question:${c.id}`, kind: "question", title: c.title || "Your document", at: c.askedAt, section: "documents", target: c.documentId });
  for (const o of desk.outcomes)
    out.push({ key: `outcome:${o.id}`, kind: "outcome", title: `${about(o.documentId)}: ${OUTCOMES[o.outcome]}`, at: o.at, section: "documents", target: o.documentId });

  for (const d of desk.documents) {
    const shown = d.versions.at(-1)!;
    if (d.may.sign) out.push({ key: `sign:${d.id}:${shown.number}`, kind: "signature", title: `${about(d.id)}, from ${d.author}`, at: shown.savedAt, section: "documents", target: d.id });
    for (const r of d.responses) out.push({ key: `reply:${r.id}`, kind: "reply", title: `${r.fromName}: ${about(d.id)}`, at: r.at, section: "documents", target: d.id });
    for (const v of d.versions)
      for (const s of v.signatures)
        if (s.delegationId !== desk.me && s.delegationId !== d.authorId)
          out.push({ key: `signed:${d.id}:${v.number}:${s.delegationId}`, kind: "signatory", title: `${s.name} signed ${about(d.id)}`, at: s.at, section: "documents", target: d.id });
    for (const e of d.events) {
      const did = { declined: "declined to sign", consent_withdrawn: "withdrew its signature from", terminated: "recorded the termination of" }[e.type];
      if (did) out.push({ key: `event:${d.id}:${e.type}:${e.version}:${e.at}`, kind: "signatory", title: `${e.by} ${did} ${about(d.id)}`, at: e.at, section: "documents", target: d.id });
    }
  }
  for (const s of desk.received) out.push({ key: `shared:${s.id}`, kind: "shared", title: `${s.from}: ${s.title}`, at: s.at, section: "foreign", target: s.id });
  for (const c of view.channels)
    if (c.open && c.deadline !== null) out.push({ key: `deadline:${c.channel}:${c.deadline}`, kind: "deadline", title: c.label, at: null, section: "briefing", target: null });

  const changed = new Map(
    db.select({ id: crisisRevision.entityId, at: max(crisisRevision.at) }).from(crisisRevision).where(eq(crisisRevision.instanceId, instanceId)).groupBy(crisisRevision.entityId).all().map((r) => [r.id, r.at]),
  );
  for (const item of view.items)
    if (RELEASED.includes(item.kind))
      // Keyed by what the delegation is shown, so a fuller or corrected release is new again.
      out.push({
        key: `item:${item.id}:${digest([item.level, item.title, item.text, item.data])}`,
        kind: "release",
        title: item.title,
        at: changed.get(item.id) ?? null,
        section: item.kind === "intelligence" ? "register" : "briefing",
        target: item.id,
      });
  return out;
}

export function cabinetState(db: Db, who: Author, now = Date.now()): CabinetState {
  return db.transaction((tx) => {
    // One snapshot for all three, so a notification never outruns what it points at.
    const view = cabinetView(tx as unknown as Db, who.id, now, who.rehearsal);
    const desk = delegateDesk(tx as unknown as Db, who, now);
    const c = view.available ? instanceFor(tx, who.rehearsal) : null;
    if (!c) return { view, desk, notices: [] };
    const read = new Set(tx.select({ key: crisisNoticeRead.key }).from(crisisNoticeRead).where(and(eq(crisisNoticeRead.instanceId, c.id), eq(crisisNoticeRead.delegationId, who.id))).all().map((r) => r.key));
    const rank = (n: Omit<Notice, "unread">) => (NEEDS_ACTION.includes(n.kind) ? 0 : 1);
    const notices = noticesOf(tx, c.id, view, desk)
      .sort((a, b) => rank(a) - rank(b) || (b.at ?? 0) - (a.at ?? 0) || a.key.localeCompare(b.key))
      .map((n) => ({ ...n, unread: !read.has(n.key) }));
    return { view, desk, notices };
  });
}

/** Changes only when something shown changes. The clocks run on the device. */
export function stateTag({ view, desk, notices }: CabinetState): string {
  const { simulation } = view;
  const rest = { ...view, now: 0, simulation: null };
  return digest([rest, simulation && { rate: simulation.rate, running: simulation.running, time: simulation.running ? null : simulation.time }, desk, notices]);
}

/** Keeps only marks for notifications this delegation currently has. */
export function markRead(db: Db, who: Author, keys: string[], now = Date.now()) {
  db.transaction(
    (tx) => {
      const c = instanceFor(tx, who.rehearsal);
      if (!c) return;
      const mine = new Set(cabinetState(tx as unknown as Db, who, now).notices.filter((n) => n.unread).map((n) => n.key));
      for (const key of new Set(keys)) if (mine.has(key)) tx.insert(crisisNoticeRead).values({ instanceId: c.id, delegationId: who.id, key, at: now }).onConflictDoNothing().run();
    },
    { behavior: "immediate" },
  );
}
