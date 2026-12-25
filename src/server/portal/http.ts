/** The checks every portal endpoint makes before it looks at what was asked. */
import { INGRESS_HEADER, isSameOrigin } from "../ingress";
import { crisisDelegate, currentPrincipal } from "../web";
import { PortalError } from "./controls";

export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function asDelegate(request: Request) {
  if (request.method === "POST" && !isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return reply({ error: "Cross-origin request refused." }, 403);
  return (await currentPrincipal("delegate")) ?? reply({ error: "Your sign-in has ended. Sign in again." }, 401);
}

/**
 * The crisis endpoints a delegation uses. On the private listener, a device that
 * holds test access is that test access and nothing else: if it has ended, the
 * answer is to sign in again, never a fall back to a real delegation.
 */
export async function asCrisisDelegate(request: Request) {
  if (request.method === "POST" && !isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return reply({ error: "Cross-origin request refused." }, 403);
  return (await crisisDelegate()) ?? reply({ error: "Your sign-in has ended. Sign in again." }, 401);
}

export async function asBoard(request: Request) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (request.method === "POST" && !isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return reply({ error: "Cross-origin request refused." }, 403);
  return (await currentPrincipal("eb")) ?? reply({ error: "Your sign-in has ended. Sign in again." }, 401);
}

/** Small JSON bodies only, refused on the declared length before being read. */
export async function readJson(request: Request, limit = 32 * 1024): Promise<{ value: unknown } | Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "Send JSON." }, 415);
  if (!(Number(request.headers.get("content-length") ?? NaN) <= limit)) return reply({ error: "Request too large." }, 413);
  return { value: await request.json().catch(() => null) };
}

export function refused(error: unknown) {
  if (error instanceof PortalError) return reply({ error: error.message }, error.status);
  throw error;
}
