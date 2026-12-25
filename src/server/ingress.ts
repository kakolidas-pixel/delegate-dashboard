/**
 * The public listener denies by default. Only these exact paths reach the application.
 * Matching runs on the raw request target, so encoded or dotted paths never qualify.
 */
export const INGRESS_HEADER = "x-secretariat-ingress";
export const CLIENT_HEADER = "x-secretariat-client";

const PAGES = new Set(["/delegate", "/delegate/crisis", "/favicon.ico", "/icon.svg"]);
/** Every endpoint the portal uses, each with its one method. Each checks the delegate session itself. */
const API: [method: "GET" | "POST", path: RegExp][] = [
  ["POST", /^\/api\/delegate\/sign-in$/],
  ["POST", /^\/api\/delegate\/sign-out$/],
  ["GET", /^\/api\/delegate\/state$/],
  ["GET", /^\/api\/delegate\/crisis$/],
  ["POST", /^\/api\/delegate\/crisis\/notices$/],
  ["GET", /^\/api\/delegate\/crisis\/documents$/],
  ["POST", /^\/api\/delegate\/crisis\/documents$/],
  ["POST", /^\/api\/delegate\/crisis\/files$/],
  ["GET", /^\/api\/delegate\/crisis\/attachments\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/],
  ["GET", /^\/api\/delegate\/resolutions\/[1-9]\d{0,8}$/],
  ["POST", /^\/api\/delegate\/submissions$/],
  ["POST", /^\/api\/delegate\/amendments$/],
  ["POST", /^\/api\/delegate\/ballot$/],
];
// Bundled assets. Of percent escapes only @ [ ] pass, so no encoded dot or slash can.
const STATIC = /^\/_next\/static\/(?:[A-Za-z0-9._~\-/\[\]()@]|%40|%5B|%5D)+$/;

// Public geography only, and the map library's worker. Nothing about the crisis is in either.
const MAP = /^\/(?:geo\/[a-z0-9-]+(?:\.[0-9a-f]{12})?\.(?:pmtiles|json)|maplibre\/[a-z0-9-]+\.mjs)$/;

export function isPublicRequestAllowed(method: string, target: string): boolean {
  const path = target.split("?", 1)[0] ?? "";
  if (path.includes("..") || path.includes("//")) return false;
  const read = method === "GET" || method === "HEAD";
  if (STATIC.test(path) || PAGES.has(path) || MAP.test(path)) return read;
  return API.some(([allowed, pattern]) => method === allowed && pattern.test(path));
}

/** CSRF: a state-changing request must come from a page on the host it is sent to. */
export function isSameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
