import { describe, expect, it } from "vitest";
import { loginEB } from "@/server/auth/login";
import { migrateDatabase, openDatabase } from "@/server/db/client";
import { committee, delegation } from "@/server/db/schema";
import { setupCommittee } from "@/server/db/setup";

function empty() {
  const db = openDatabase(":memory:");
  migrateDatabase(db);
  return db;
}

describe("setting up the real committee", () => {
  it("creates chairs who can sign in, with no delegations and no demonstration mark", () => {
    const db = empty();
    const made = setupCommittee(db, [{ username: "Chair.One", displayName: "First Chair" }]);
    expect(db.select().from(committee).get()!.isDemo).toBe(false);
    expect(db.select().from(delegation).all()).toEqual([]);
    expect(loginEB(db, "chair.one", made.chairs[0]!.password)).toBeTruthy();
  });

  it("refuses bad input and a second run, leaving nothing half made", () => {
    const db = empty();
    expect(() => setupCommittee(db, [])).toThrow("at least one chair");
    expect(() => setupCommittee(db, [{ username: "a b", displayName: "X" }])).toThrow("username");
    expect(db.select().from(committee).get()).toBeUndefined();
    setupCommittee(db, [{ username: "chair.one", displayName: "First" }]);
    expect(() => setupCommittee(db, [{ username: "chair.two", displayName: "Second" }])).toThrow("already holds");
  });
});
