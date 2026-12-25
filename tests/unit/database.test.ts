import { beforeAll, describe, expect, it } from "vitest";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { seedDemo } from "@/server/db/seed";

let db: Db;

beforeAll(() => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
});

describe("database", () => {
  it("keeps the audit history append-only", () => {
    expect(() => db.$client.exec("UPDATE audit_event SET action = 'x'")).toThrow(/append-only/);
    expect(() => db.$client.exec("DELETE FROM audit_event")).toThrow(/append-only/);
  });

  it("marks seeded records as demonstration data and refuses to seed twice", () => {
    expect(db.$client.prepare("SELECT is_demo FROM committee").get()).toEqual({ is_demo: 1 });
    expect(() => seedDemo(db)).toThrow(/refused/);
  });

  it("enforces foreign keys", () => {
    expect(() =>
      db.$client.exec("INSERT INTO agenda (committee_id, code, title, position) VALUES (999, 'Z', 't', 1)"),
    ).toThrow(/FOREIGN KEY/);
  });
});
