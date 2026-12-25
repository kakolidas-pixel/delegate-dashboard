import { ProceduralError } from "@/lib/procedure/engine";
import { getDb } from "@/server/db/client";
import { DisplayCommand, DisplayConflict, executeDisplay, portalUrl, readDisplayState } from "@/server/display";
import { INGRESS_HEADER, isSameOrigin } from "@/server/ingress";
import { announceDisplay, listDisplays } from "@/server/realtime/bus";
import { currentPrincipal } from "@/server/web";

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** The production console's view: what is set, which screens are connected, and where delegates go. */
const status = () => ({
  now: Date.now(),
  state: readDisplayState(getDb()),
  displays: listDisplays(),
  portalUrl: portalUrl(),
});

export async function GET() {
  if (!(await currentPrincipal("eb"))) return new Response("Not signed in", { status: 401 });
  return reply(status());
}

export async function POST(request: Request) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return reply({ error: "Cross-origin request refused." }, 403);
  const member = await currentPrincipal("eb");
  if (!member) return reply({ error: "Your sign-in has ended. Sign in again." }, 401);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "Send JSON." }, 415);
  if (!(Number(request.headers.get("content-length") ?? NaN) <= 4096)) return reply({ error: "Request too large." }, 413);
  const body = DisplayCommand.safeParse(await request.json().catch(() => null));
  if (!body.success) return reply({ error: "That request was not understood." }, 400);

  try {
    executeDisplay(getDb(), member, body.data);
    announceDisplay();
    return reply(status());
  } catch (error) {
    if (error instanceof DisplayConflict) return reply({ error: error.message, ...status() }, 409);
    if (error instanceof ProceduralError) return reply({ error: error.message, ...status() }, 422);
    throw error;
  }
}
