/** Board accounts: any number of chairs, added and disabled by one another. */
import { beforeEach, describe, expect, it } from "vitest";
import { AccountCommand, executeAccount, listAccounts } from "@/server/auth/accounts";
import { loginEB } from "@/server/auth/login";
import { resolveSession } from "@/server/auth/sessions";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { auditEvent } from "@/server/db/schema";
import { seedDemo, type DemoCredentials } from "@/server/db/seed";
import { isPublicRequestAllowed } from "@/server/ingress";

let db: Db;
let demo: DemoCredentials;
const chair = { id: 1, name: "Demo Chair" };
const vice = { id: 2, name: "Demo Vice-Chair" };

beforeEach(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  demo = seedDemo(db);
});

const add = (username: string, displayName: string) => executeAccount(db, chair, AccountCommand.parse({ type: "add", username, displayName }))!;
const signedIn = (token: string | null) => resolveSession(db, "eb", token ?? undefined);

describe("chair accounts", () => {
  it("adds any number of chairs, each able to sign in", () => {
    for (let n = 3; n <= 7; n++) {
      const issued = add(`chair${n}`, `Chair ${n}`);
      expect(signedIn(loginEB(db, issued.username, issued.password))?.name).toBe(`Chair ${n}`);
    }
    expect(listAccounts(db)).toHaveLength(7);
  });

  it("refuses a username or name already taken, and a badly formed username", () => {
    expect(() => add("chair.demo", "Someone else")).toThrow(/username/);
    expect(() => add("another", "demo chair")).toThrow(/name/);
    expect(AccountCommand.safeParse({ type: "add", username: "a b", displayName: "X" }).success).toBe(false);
    // Usernames are kept in lower case.
    expect(add("Third.Chair", "Third").username).toBe("third.chair");
  });

  it("replaces a password and signs that chair out everywhere", () => {
    const old = demo.eb[1]!;
    const token = loginEB(db, old.username, old.password);
    const issued = executeAccount(db, chair, { type: "reset", userId: vice.id })!;
    expect(signedIn(token)).toBeNull();
    expect(loginEB(db, old.username, old.password)).toBeNull();
    expect(signedIn(loginEB(db, old.username, issued.password))).not.toBeNull();
  });

  it("keeps the asking session when a chair replaces their own password", () => {
    const [here, elsewhere] = [0, 1].map(() => loginEB(db, demo.eb[0]!.username, demo.eb[0]!.password)!);
    executeAccount(db, chair, { type: "reset", userId: chair.id }, here);
    expect(signedIn(here!)).not.toBeNull();
    expect(signedIn(elsewhere!)).toBeNull();
  });

  it("disables and restores, never leaving the Board without an account", () => {
    const { username, password } = demo.eb[1]!;
    const token = loginEB(db, username, password);
    expect(() => executeAccount(db, chair, { type: "disable", userId: chair.id })).toThrow(/own account/);
    executeAccount(db, chair, { type: "disable", userId: vice.id });
    expect(signedIn(token)).toBeNull();
    expect(loginEB(db, username, password)).toBeNull();
    // A disabled chair's late command does nothing, so two cannot disable each other.
    expect(() => executeAccount(db, vice, { type: "disable", userId: chair.id })).toThrow(/no longer active/);
    expect(() => executeAccount(db, chair, { type: "reset", userId: vice.id })).toThrow(/Enable/);
    executeAccount(db, chair, { type: "enable", userId: vice.id });
    expect(signedIn(token)).toBeNull();
    expect(signedIn(loginEB(db, username, password))).not.toBeNull();
  });

  it("keeps passwords out of the record and the list, and stays off the public listener", () => {
    const issued = add("third", "Third Chair");
    const written = JSON.stringify([db.select().from(auditEvent).all(), listAccounts(db)]);
    expect(written).toContain("accounts.added");
    expect(written).not.toContain(issued.password);
    expect(written).not.toContain("scrypt$");
    for (const method of ["GET", "POST"]) expect(isPublicRequestAllowed(method, "/api/eb/accounts")).toBe(false);
  });
});
