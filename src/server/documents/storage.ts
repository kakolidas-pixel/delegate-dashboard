/** The original PDFs. Written once, under a generated name, and checked on every read. */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const MAX_BYTES = 15 * 1024 * 1024;
const KEY = /^[0-9a-f-]{36}$/;

export const documentsDir = () =>
  resolve(/* turbopackIgnore: true */ process.env.DOCUMENTS_PATH ?? join(dirname(process.env.DATABASE_PATH ?? "./data/secretariat.db"), "documents"));

export const sha256Of = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

export function pathOf(key: string) {
  if (!KEY.test(key)) throw new Error("Bad storage key");
  return join(documentsDir(), `${key}.pdf`);
}

export class UploadRefused extends Error {}

/** The declared type, the name, the size and the bytes themselves must all say PDF. */
export function checkPdf(name: string, type: string, data: Uint8Array) {
  const refuse = (message: string) => {
    throw new UploadRefused(message);
  };
  if (type !== "application/pdf" || !/\.pdf$/i.test(name)) refuse("Only PDF files can be submitted.");
  if (!data.length) refuse("The file is empty.");
  if (data.length > MAX_BYTES) refuse(`The file is over ${MAX_BYTES / 1024 / 1024} MB.`);
  const head = Buffer.from(data.subarray(0, 8)).toString("latin1");
  if (!/^%PDF-[12]\.\d/.test(head)) refuse("The file does not begin as a PDF does, whatever it is named.");
  if (!Buffer.from(data.subarray(-2048)).includes("%%EOF")) refuse("The PDF is incomplete. Ask for it again.");
}

export function storeOriginal(data: Uint8Array) {
  const key = randomUUID();
  mkdirSync(documentsDir(), { recursive: true, mode: 0o700 });
  // "wx": never writes over a file that exists.
  writeFileSync(pathOf(key), data, { flag: "wx", mode: 0o400 });
  chmodSync(pathOf(key), 0o400);
  return { key, sha256: sha256Of(data) };
}

/** The bytes as submitted, or null if the file is missing or no longer matches its checksum. */
export function readOriginal(key: string, checksum: string): Buffer | null {
  if (!existsSync(pathOf(key))) return null;
  const data = readFileSync(pathOf(key));
  return sha256Of(data) === checksum ? data : null;
}
