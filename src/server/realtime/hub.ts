import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { COOKIE_NAMES, resolveSession } from "../auth/sessions";
import type { Db } from "../db/client";
import { isSameOrigin } from "../ingress";
import { bus, displayLinks } from "./bus";

/**
 * Two channels on the private listener. `/ws` is for the Board and `/ws/display`
 * for Chamber Displays. Neither carries the record or a scene: they say that
 * something changed, and each client fetches what it is allowed to see.
 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  return header
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];
}

const BEAT_MS = 5000;

export function attachRealtime(server: Server, db: Db, fallback: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });
  const board = new Map<WebSocket, string>();
  const displays = new Map<WebSocket, { kind: "display" | "eb"; token: string; answered: boolean }>();
  const send = (ws: WebSocket, message: object) => ws.send(JSON.stringify(message));
  const toBoard = (message: object) => {
    for (const [ws, token] of board) if (resolveSession(db, "eb", token)) send(ws, message);
  };

  function openBoard(ws: WebSocket, token: string) {
    board.set(ws, token);
    ws.on("close", () => board.delete(ws));
    send(ws, { type: "ready" });
  }

  function openDisplay(ws: WebSocket, kind: "display" | "eb", token: string) {
    const principal = resolveSession(db, kind, token)!;
    const socket = { kind, token, answered: true };
    displays.set(ws, socket);
    // A Board member looking at /display is not a paired screen and is not listed as one.
    if (kind === "display") displayLinks.set(ws, { id: principal.id, name: principal.name, connectedAt: Date.now(), seenAt: Date.now(), showing: null });
    const seen = () => {
      socket.answered = true;
      const link = displayLinks.get(ws);
      if (link) link.seenAt = Date.now();
    };
    ws.on("pong", seen);
    ws.on("message", (data) => {
      seen();
      const link = displayLinks.get(ws);
      const match = /^\{"type":"shown","version":"(\d{1,12}\.\d{1,12})"\}$/.exec(String(data));
      if (link && match && link.showing !== match[1]) {
        link.showing = match[1]!;
        toBoard({ type: "display" });
      }
    });
    ws.on("close", () => {
      displays.delete(ws);
      if (displayLinks.delete(ws)) toBoard({ type: "display" });
    });
    send(ws, { type: "ready" });
    if (kind === "display") toBoard({ type: "display" });
  }

  server.on("upgrade", (req, socket, head) => {
    const path = req.url?.split("?", 1)[0];
    if (path !== "/ws" && path !== "/ws/display") return fallback(req, socket, head);
    const token = (kind: "eb" | "display") => {
      const value = readCookie(req.headers.cookie, COOKIE_NAMES[kind]);
      return resolveSession(db, kind, value) ? value! : null;
    };
    const asDisplay = path === "/ws/display" ? token("display") : null;
    const asBoard = token("eb");
    const allowed = path === "/ws" ? asBoard : (asDisplay ?? asBoard);
    if (!isSameOrigin(req.headers.origin ?? null, req.headers.host ?? null) || !allowed) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => ws.terminate());
      if (path === "/ws") openBoard(ws, allowed);
      else openDisplay(ws, asDisplay ? "display" : "eb", allowed);
    });
  });

  const beat = setInterval(() => {
    for (const [ws, token] of board) {
      // Signing out or disabling an account closes its open sockets.
      if (!resolveSession(db, "eb", token)) ws.close(4001, "session ended");
      else send(ws, { type: "beat" });
    }
    for (const [ws, socket] of displays) {
      if (!resolveSession(db, socket.kind, socket.token)) ws.close(4001, "session ended");
      // Two beats without an answer: the screen is gone, whatever TCP believes.
      else if (!socket.answered) ws.terminate();
      else {
        socket.answered = false;
        ws.ping();
        send(ws, { type: "beat" });
      }
    }
    if (displayLinks.size) toBoard({ type: "display" });
  }, BEAT_MS);

  const tellDisplays = () => {
    for (const [ws, socket] of displays) if (resolveSession(db, socket.kind, socket.token)) send(ws, { type: "changed" });
  };
  const onRevision = (revision: number) => {
    toBoard({ type: "revision", revision });
    tellDisplays();
  };
  const onDisplay = () => {
    toBoard({ type: "display" });
    tellDisplays();
  };
  // Documents have their own revisions, so they never make a procedural command stale.
  const onDocuments = () => {
    toBoard({ type: "documents" });
    tellDisplays();
  };
  bus.on("documents", onDocuments);
  bus.on("revision", onRevision);
  bus.on("display", onDisplay);
  server.on("close", () => {
    clearInterval(beat);
    bus.off("revision", onRevision);
    bus.off("display", onDisplay);
    bus.off("documents", onDocuments);
  });
}
