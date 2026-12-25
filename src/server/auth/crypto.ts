import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";

const N = 2 ** 15;
const OPTIONS = { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize("NFKC"), salt, 32, OPTIONS);
  return `scrypt$${N}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, cost, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !cost || !salt || !key) return false;
  const expected = Buffer.from(key, "base64url");
  const actual = scryptSync(password.normalize("NFKC"), Buffer.from(salt, "base64url"), expected.length, {
    ...OPTIONS,
    N: Number(cost),
  });
  return timingSafeEqual(actual, expected);
}

/** For high-entropy random secrets only (session tokens, access codes). */
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export const newToken = () => randomBytes(32).toString("base64url");

// No 0/O, 1/I/L: codes are read aloud and typed on phones.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function newAccessCode(): string {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${group()}-${group()}-${group()}`;
}

/** Accepts the code however it was typed: any case, with or without dashes and spaces. */
export function normaliseAccessCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(.{4})(?=.)/g, "$1-");
}
