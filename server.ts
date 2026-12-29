/**
 * Persistent Node server. Two listeners, so that private administration and
 * public delegate access never share an ingress.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { loadEnvFile } from "node:process";
import next from "next";
import { kickAi } from "./src/server/ai/queue";
import { startScheduler } from "./src/server/crisis/scheduler";
import { getDb, migrateDatabase } from "./src/server/db/client";
import { kickQueue } from "./src/server/documents/queue";
import { serveGeo } from "./src/server/geo/assets";
import { CLIENT_HEADER, INGRESS_HEADER, isPublicRequestAllowed } from "./src/server/ingress";
import { attachRealtime } from "./src/server/realtime/hub";

try {
  loadEnvFile(".env");
} catch {
  // No .env file: the defaults below apply.
}

const env = process.env;
const dev = env.NODE_ENV !== "production";
const listeners = {
  private: { host: env.PRIVATE_HOST ?? "127.0.0.1", port: Number(env.PRIVATE_PORT ?? 3000) },
  public: { host: env.PUBLIC_HOST ?? "127.0.0.1", port: Number(env.PUBLIC_PORT ?? 3001) },
};

const db = getDb();
migrateDatabase(db);

const privateServer = createServer();
const publicServer = createServer();
const app = next({ dev, hostname: listeners.private.host, port: listeners.private.port, httpServer: privateServer });
await app.prepare();
const handle = app.getRequestHandler();
const upgrade = app.getUpgradeHandler();

/** Overwrite, never trust, the headers the application relies on. */
function stamp(req: IncomingMessage, ingress: "private" | "public") {
  req.headers[INGRESS_HEADER] = ingress;
  const forwarded = ingress === "public" ? req.headers["cf-connecting-ip"] : undefined;
  req.headers[CLIENT_HEADER] = typeof forwarded === "string" ? forwarded : (req.socket.remoteAddress ?? "unknown");
  delete req.headers["x-middleware-subrequest"];
}

function refuse(res: ServerResponse) {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  res.end("Not found");
}

privateServer.on("request", (req, res) => {
  stamp(req, "private");
  void serveGeo(req, res).then((served) => (served ? undefined : handle(req, res)));
});

publicServer.on("request", (req, res) => {
  // No Server Actions exist; refuse the header outright so none can be reached from outside.
  if (req.headers["next-action"] || !isPublicRequestAllowed(req.method ?? "GET", req.url ?? "")) return refuse(res);
  stamp(req, "public");
  void serveGeo(req, res).then((served) => (served ? undefined : handle(req, res)));
});
publicServer.on("upgrade", (_req, socket) => socket.destroy());

attachRealtime(privateServer, db, (req, socket, head) => {
  if (dev) void upgrade(req, socket, head);
  else socket.destroy();
});

privateServer.listen(listeners.private.port, listeners.private.host, () =>
  console.log(`Private (Board, display)  http://${listeners.private.host}:${listeners.private.port}`),
);
publicServer.listen(listeners.public.port, listeners.public.host, () =>
  console.log(`Public  (delegates only)  http://${listeners.public.host}:${listeners.public.port}/delegate`),
);

// Publications that fell due while the server was off are dealt with at once.
startScheduler(db);
// Anything left unread when the server last stopped.
void kickQueue(db);
// Optional, and never awaited: Ollama may be absent. The repeat picks up new
// submissions for automatic analysis.
void kickAi(db);
setInterval(() => void kickAi(db), 10_000).unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    db.$client.close();
    process.exit(0);
  });
}
