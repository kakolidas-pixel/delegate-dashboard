/**
 * Files attached to intelligence reports. Written once under a generated name,
 * beside the submitted originals so that one folder is backed up.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { crisisAttachment, crisisDocumentVersion } from "../db/crisis-schema";
import { documentsDir, sha256Of } from "../documents/storage";
import type { Actor } from "../proceedings";
import { audit, theInstance, type Tx } from "./changes";
import { refuse } from "./errors";
import { channelsOf, instanceFor } from "./instance";
import { worldFor } from "./view";

export const MAX_ATTACHMENT = 10 * 1024 * 1024;

const pathOf = (id: string) => join(documentsDir(), "crisis", id);

/** The type comes from the bytes, never from the name or what the sender declared. */
export function typeOf(data: Uint8Array) {
  const head = Buffer.from(data.subarray(0, 8));
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf" as const;
  if (head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png" as const;
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg" as const;
  return refuse("Attach a PDF, PNG or JPEG file.");
}

type Upload = { name: string; data: Uint8Array };
// No directory parts, quotes or control characters: the name is sent back in a header.
export const safeName = (given: string) => (given.split(/[\\/]/).pop() ?? "").replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(-120).trim() || "attachment";

/** Checks the file, writes it once under a new name, then records it with its audit entry. */
export function keepFile(db: Db, instanceId: number, file: Upload, owner: { delegationId: number | null; label: string; audit: (tx: Tx, name: string, id: string) => void }, now = Date.now()) {
  if (theInstance(db, instanceId).status === "concluded") refuse("That crisis has concluded. Its record is closed.");
  if (!file.data.length || file.data.length > MAX_ATTACHMENT) refuse(`Attach a file of up to ${MAX_ATTACHMENT / 1024 / 1024} MB.`);
  const mime = typeOf(file.data);
  const name = safeName(file.name);
  const id = randomUUID();
  mkdirSync(join(documentsDir(), "crisis"), { recursive: true, mode: 0o700 });
  writeFileSync(pathOf(id), file.data, { flag: "wx", mode: 0o400 });
  db.transaction(
    (tx) => {
      tx.insert(crisisAttachment).values({ instanceId, id, name, mime, size: file.data.length, sha256: sha256Of(file.data), uploadedBy: owner.label, uploadedAt: now, delegationId: owner.delegationId }).run();
      owner.audit(tx, name, id);
    },
    { behavior: "immediate" },
  );
  return { id, name };
}

export const addAttachment = (db: Db, actor: Actor, instanceId: number, file: Upload, now = Date.now()) =>
  keepFile(db, instanceId, file, { delegationId: null, label: actor.name, audit: (tx, name, attachmentId) => audit(tx, actor, instanceId, "crisis.attachment_added", name, { attachmentId }) }, now);

/** The Board's own files, which reports may carry. A delegation's uploads are never offered for that. */
export const listAttachments = (db: Db, instanceId: number) =>
  db
    .select({ id: crisisAttachment.id, name: crisisAttachment.name, size: crisisAttachment.size })
    .from(crisisAttachment)
    .where(and(eq(crisisAttachment.instanceId, instanceId), isNull(crisisAttachment.delegationId)))
    .orderBy(desc(crisisAttachment.uploadedAt))
    .all();

function read(db: Db, instanceId: number, id: string) {
  const row = db.select().from(crisisAttachment).where(and(eq(crisisAttachment.instanceId, instanceId), eq(crisisAttachment.id, id))).get();
  if (!row || !existsSync(pathOf(row.id))) return null;
  const data = readFileSync(pathOf(row.id));
  return sha256Of(data) === row.sha256 ? { name: row.name, mime: row.mime, data } : null;
}

export const boardAttachment = (db: Db, instanceId: number, id: string) => read(db, instanceId, id);

/**
 * A delegation may fetch a file it uploaded, one on a fixed document version that
 * names it, or one on a record it currently holds in full. Permission is worked
 * out at the moment of the request.
 */
export function delegateAttachment(db: Db, delegationId: number, id: string, now = Date.now(), rehearsal?: number) {
  const crisis = instanceFor(db, rehearsal);
  if (!crisis || crisis.status === "concluded" || !channelsOf(db, crisis.id).find((c) => c.channel === "delegate_access")?.open) return null;
  const own = db.select({ by: crisisAttachment.delegationId }).from(crisisAttachment).where(and(eq(crisisAttachment.instanceId, crisis.id), eq(crisisAttachment.id, id))).get();
  if (!own) return null;
  const carries = () =>
    own.by === null
      ? worldFor(db, crisis.id, { kind: "delegation", id: delegationId }, now).some((i) => i.files?.some((f) => f.id === id))
      : own.by === delegationId ||
        db
          .select({ meta: crisisDocumentVersion.meta })
          .from(crisisDocumentVersion)
          .where(and(eq(crisisDocumentVersion.instanceId, crisis.id), eq(crisisDocumentVersion.sealed, true)))
          .all()
          .some((v) => {
            const meta = JSON.parse(v.meta) as { attachmentIds?: string[]; partyIds?: number[] };
            return Boolean(meta.attachmentIds?.includes(id) && meta.partyIds?.includes(delegationId));
          });
  return carries() ? read(db, crisis.id, id) : null;
}

/** Puts a scenario's file where an instance reads it, once, checking any copy already there. */
export function installAsset(id: string, data: Buffer, checksum: string) {
  mkdirSync(join(documentsDir(), "crisis"), { recursive: true, mode: 0o700 });
  if (!existsSync(pathOf(id))) writeFileSync(pathOf(id), data, { flag: "wx", mode: 0o400 });
  else if (sha256Of(readFileSync(pathOf(id))) !== checksum) refuse("A different file is already stored under that identifier.");
}

export const fileResponse = (file: { name: string; mime: string; data: Buffer }) =>
  new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mime,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Content-Length": String(file.data.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
