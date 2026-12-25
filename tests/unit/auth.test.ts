import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword, newAccessCode, normaliseAccessCode, verifyPassword } from "@/server/auth/crypto";
import { loginDelegate, loginEB, pairDisplay } from "@/server/auth/login";
import { createRateLimiter } from "@/server/auth/rate-limit";
import { createSession, resolveSession, revokeSession, SESSION_TTL } from "@/server/auth/sessions";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { authSession, delegation, ebUser } from "@/server/db/schema";
import { seedDemo, type DemoCredentials } from "@/server/db/seed";

let db: Db;
let demo: DemoCredentials;

beforeAll(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  demo = seedDemo(db);
});

describe("passwords and codes", () => {
  it("salts hashes and verifies only the right password", () => {
    const hash = hashPassword("example-one");
    expect(hash).not.toBe(hashPassword("example-one"));
    expect(verifyPassword("example-one", hash)).toBe(true);
    expect(verifyPassword("example-two", hash)).toBe(false);
    expect(verifyPassword("example-one", "garbage")).toBe(false);
  });

  it("accepts an access code however it is typed", () => {
    const code = newAccessCode();
    expect(code).toMatch(/^[A-HJ-KM-NP-Z2-9]{4}(-[A-HJ-KM-NP-Z2-9]{4}){2}$/);
    expect(normaliseAccessCode(` ${code.toLowerCase().replaceAll("-", " ")} `)).toBe(code);
  });
});

describe("sessions and permissions", () => {
  it("signs in both Board members with identical authority", () => {
    for (const { username, password } of demo.eb) {
      const token = loginEB(db, username, password)!;
      expect(resolveSession(db, "eb", token)?.kind).toBe("eb");
    }
    expect(Object.keys(db.select().from(ebUser).get()!)).not.toContain("role");
  });

  it("refuses a wrong password and an unknown name", () => {
    expect(loginEB(db, demo.eb[0]!.username, "wrong")).toBeNull();
    expect(loginEB(db, "nobody", "wrong")).toBeNull();
  });

  it("never lets one kind of session act as another", () => {
    const tokens = {
      eb: loginEB(db, demo.eb[0]!.username, demo.eb[0]!.password)!,
      delegate: loginDelegate(db, demo.delegations[0]!.accessCode)!,
      display: pairDisplay(db, demo.display.key)!,
    };
    const kinds = ["eb", "delegate", "display"] as const;
    for (const held of kinds)
      for (const asked of kinds) expect(resolveSession(db, asked, tokens[held]) !== null).toBe(held === asked);
  });

  it("stores no raw token", () => {
    const token = createSession(db, "eb", 1);
    expect(db.select().from(authSession).all().map((s) => s.tokenHash)).not.toContain(token);
  });

  it("ends sessions on expiry, sign-out and account disablement", () => {
    const now = new Date();
    const expired = createSession(db, "eb", 1, new Date(now.getTime() - SESSION_TTL.eb - 1));
    expect(resolveSession(db, "eb", expired)).toBeNull();

    const signedOut = createSession(db, "eb", 1);
    revokeSession(db, signedOut);
    expect(resolveSession(db, "eb", signedOut)).toBeNull();

    const disabled = createSession(db, "eb", 2);
    db.update(ebUser).set({ disabledAt: now }).where(eq(ebUser.id, 2)).run();
    expect(resolveSession(db, "eb", disabled)).toBeNull();
  });

  it("revokes delegate access immediately", () => {
    const { code, accessCode } = demo.delegations[1]!;
    const token = loginDelegate(db, accessCode)!;
    db.update(delegation).set({ accessRevokedAt: new Date() }).where(eq(delegation.code, code)).run();
    expect(resolveSession(db, "delegate", token)).toBeNull();
    expect(loginDelegate(db, accessCode)).toBeNull();
  });
});

describe("rate limiter", () => {
  it("blocks after the failure limit and recovers after the window", () => {
    const limiter = createRateLimiter(2, 1000);
    limiter.fail("a", 0);
    expect(limiter.isBlocked("a", 1)).toBe(false);
    limiter.fail("a", 1);
    expect(limiter.isBlocked("a", 2)).toBe(true);
    expect(limiter.isBlocked("b", 2)).toBe(false);
    expect(limiter.isBlocked("a", 1500)).toBe(false);
  });
});
