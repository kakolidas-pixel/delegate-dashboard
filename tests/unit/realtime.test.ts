import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { COOKIE_NAMES, createSession } from "@/server/auth/sessions";
import { migrateDatabase, openDatabase, type Db } from "@/server/db/client";
import { displayDevice } from "@/server/db/schema";
import { seedDemo } from "@/server/db/seed";
import { announceDisplay, announceRevision, listDisplays } from "@/server/realtime/bus";
import { attachRealtime } from "@/server/realtime/hub";

let db: Db;
let server: Server;
let base: string;
const open: WebSocket[] = [];

beforeEach(async () => {
  db = openDatabase(":memory:");
  migrateDatabase(db);
  seedDemo(db);
  server = createServer();
  attachRealtime(server, db, (_req, socket) => socket.destroy());
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const ws of open.splice(0)) ws.terminate();
  await new Promise((done) => server.close(done));
});

const cookie = (kind: "eb" | "display") => `${COOKIE_NAMES[kind]}=${createSession(db, kind, 1)}`;

function connect(path: string, headers: Record<string, string>) {
  const ws = new WebSocket(`ws://${base}${path}`, { headers: { origin: `http://${base}`, ...headers } });
  open.push(ws);
  const messages: { type: string }[] = [];
  ws.on("message", (data) => messages.push(JSON.parse(String(data))));
  return new Promise<{ ws: WebSocket; messages: typeof messages }>((done, fail) => {
    ws.on("open", () => done({ ws, messages }));
    ws.on("error", fail);
  });
}
const until = async (test: () => boolean) => {
  for (let i = 0; i < 100 && !test(); i++) await new Promise((done) => setTimeout(done, 10));
  expect(test()).toBe(true);
};

describe("display channel", () => {
  it("refuses the unpaired, the cross-origin, and a display on the Board channel", async () => {
    await expect(connect("/ws/display", {})).rejects.toThrow();
    await expect(connect("/ws/display", { cookie: cookie("display"), origin: "http://elsewhere.example" })).rejects.toThrow();
    await expect(connect("/ws", { cookie: cookie("display") })).rejects.toThrow();
  });

  it("tells every display that something changed, and nothing else", async () => {
    const [a, b] = [await connect("/ws/display", { cookie: cookie("display") }), await connect("/ws/display", { cookie: cookie("display") })];
    await until(() => listDisplays().length === 2);
    announceRevision(7);
    announceDisplay();
    for (const c of [a, b]) {
      await until(() => c.messages.filter((m) => m.type === "changed").length === 2);
      // No revision, record or scene travels on the socket.
      for (const m of c.messages) expect(Object.keys(m)).toEqual(["type"]);
    }
  });

  it("tracks what each display says it is showing, and forgets it when it leaves", async () => {
    const board = await connect("/ws", { cookie: cookie("eb") });
    const screen = await connect("/ws/display", { cookie: cookie("display") });
    await until(() => listDisplays().length === 1);
    screen.ws.send(JSON.stringify({ type: "shown", version: "3.1" }));
    await until(() => listDisplays()[0]!.showing === "3.1");
    await until(() => board.messages.some((m) => m.type === "display"));
    screen.ws.close();
    await until(() => listDisplays().length === 0);

    const again = await connect("/ws/display", { cookie: cookie("display") });
    await until(() => again.messages.some((m) => m.type === "ready"));
    expect(listDisplays()).toHaveLength(1);
  });

  it("does not list a Board member's own view as a screen", async () => {
    const own = await connect("/ws/display", { cookie: cookie("eb") });
    await until(() => own.messages.some((m) => m.type === "ready"));
    expect(listDisplays()).toHaveLength(0);
  });

  it("closes a revoked display at the next heartbeat", async () => {
    const screen = await connect("/ws/display", { cookie: cookie("display") });
    db.update(displayDevice).set({ revokedAt: new Date() }).where(eq(displayDevice.id, 1)).run();
    const code = await new Promise((done) => screen.ws.on("close", done));
    expect(code).toBe(4001);
  }, 10_000);
});
