/**
 * Serves the built map files and the MapLibre worker: byte ranges, long caching
 * for content-named files, and nothing outside two fixed folders. The browser
 * does all the drawing; the server only hands out bytes.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve } from "node:path";

const ROUTES: [pattern: RegExp, folder: () => string][] = [
  [/^\/geo\/([a-z0-9-]+(?:\.[0-9a-f]{12})?\.(?:pmtiles|json))$/, () => process.env.GEO_PATH ?? "data/geo"],
  [/^\/maplibre\/([a-z0-9-]+\.mjs)$/, () => "node_modules/maplibre-gl/dist"],
];
const TYPES: Record<string, string> = { pmtiles: "application/octet-stream", json: "application/json; charset=utf-8", mjs: "text/javascript; charset=utf-8" };

export const isGeoPath = (path: string) => ROUTES.some(([pattern]) => pattern.test(path));

/** One range only, which is all the tile reader asks for. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | "unsatisfiable" | null {
  const match = header && /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end || start >= size ? "unsatisfiable" : { start, end };
}

/** True if the request was for a map file and has been answered. */
export async function serveGeo(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const path = (req.url ?? "").split("?", 1)[0]!;
  const route = ROUTES.find(([pattern]) => pattern.test(path));
  if (!route || (req.method !== "GET" && req.method !== "HEAD")) return false;
  const name = route[0].exec(path)![1]!;
  const file = join(resolve(route[1]()), name);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("Not found");
    return true;
  }
  const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const headers: Record<string, string | number> = {
    "content-type": TYPES[name.slice(name.lastIndexOf(".") + 1)]!,
    "accept-ranges": "bytes",
    etag,
    "x-content-type-options": "nosniff",
    "cache-control": /\.[0-9a-f]{12}\./.test(name) ? "public, max-age=31536000, immutable" : "no-cache",
  };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  const range = parseRange(req.headers.range, info.size);
  if (range === "unsatisfiable") {
    res.writeHead(416, { ...headers, "content-range": `bytes */${info.size}` });
    res.end();
    return true;
  }
  const { start, end } = range ?? { start: 0, end: info.size - 1 };
  res.writeHead(range ? 206 : 200, { ...headers, "content-length": end - start + 1, ...(range && { "content-range": `bytes ${start}-${end}/${info.size}` }) });
  if (req.method === "HEAD" || info.size === 0) res.end();
  else createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
  return true;
}
