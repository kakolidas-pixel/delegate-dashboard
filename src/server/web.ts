/** Request-side authorisation and cookie handling for pages and route handlers. */
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAMES, resolveSession, SESSION_TTL, type Kind, type Principal } from "./auth/sessions";
import { getDb } from "./db/client";
import { CLIENT_HEADER, INGRESS_HEADER, isSameOrigin } from "./ingress";

/** Board and display identities exist only on the private listener. Absent header: treated as public. */
export async function currentPrincipal<K extends Kind>(kind: K): Promise<Extract<Principal, { kind: K }> | null> {
  const [jar, head] = [await cookies(), await headers()];
  if (kind !== "delegate" && head.get(INGRESS_HEADER) !== "private") return null;
  return resolveSession(getDb(), kind, jar.get(COOKIE_NAMES[kind])?.value);
}

/** A delegation, or a chair's test access to a rehearsal, which exists on the private listener only. */
export async function crisisDelegate() {
  const [jar, head] = [await cookies(), await headers()];
  if (head.get(INGRESS_HEADER) === "private" && jar.get(COOKIE_NAMES.rehearsal)?.value) return currentPrincipal("rehearsal");
  return currentPrincipal("delegate");
}

export async function requireEB() {
  return (await currentPrincipal("eb")) ?? redirect("/login");
}

export function sessionCookie(kind: Kind, token: string | null, request: Request): string {
  const secure =
    request.headers.get(INGRESS_HEADER) === "private"
      ? process.env.PRIVATE_COOKIE_SECURE === "true"
      : process.env.PUBLIC_COOKIE_SECURE !== "false";
  const age = token ? Math.floor(SESSION_TTL[kind] / 1000) : 0;
  return `${COOKIE_NAMES[kind]}=${token ?? ""}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? "; Secure" : ""}`;
}

export function seeOther(location: string, cookie?: string) {
  const out = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (cookie) out.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: out });
}

export const clientKey = (request: Request) => request.headers.get(CLIENT_HEADER) ?? "unknown";

/** Returns the form, or a refusal if the request is cross-origin, oversized or on the wrong listener. */
export async function readForm(request: Request, options: { privateOnly: boolean }): Promise<FormData | Response> {
  if (options.privateOnly && request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!isSameOrigin(request.headers.get("origin"), request.headers.get("host")))
    return new Response("Cross-origin request refused", { status: 403 });
  const length = Number(request.headers.get("content-length") ?? NaN);
  if (!(length <= 4096)) return new Response("Request too large", { status: 413 });
  return request.formData();
}

export function readCookieValue(request: Request, kind: Kind) {
  const match = new RegExp(`(?:^|;\\s*)${COOKIE_NAMES[kind]}=([^;]*)`).exec(request.headers.get("cookie") ?? "");
  return match?.[1];
}
