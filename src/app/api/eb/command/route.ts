import { CommandRequest } from "@/lib/procedure/commands";
import { ProceduralError } from "@/lib/procedure/engine";
import { getDb } from "@/server/db/client";
import { INGRESS_HEADER, isSameOrigin } from "@/server/ingress";
import { ConflictError, execute, getSnapshot } from "@/server/proceedings";
import { announceRevision } from "@/server/realtime/bus";
import { currentPrincipal } from "@/server/web";

const LIMIT = 64 * 1024;
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return reply({ error: "Cross-origin request refused." }, 403);
  const member = await currentPrincipal("eb");
  if (!member) return reply({ error: "Your sign-in has ended. Sign in again." }, 401);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "Send JSON." }, 415);
  if (!(Number(request.headers.get("content-length") ?? NaN) <= LIMIT)) return reply({ error: "Request too large." }, 413);
  const body = CommandRequest.safeParse(await request.json().catch(() => null));
  if (!body.success) return reply({ error: body.error.issues[0]?.message ?? "That request was not understood." }, 400);

  const db = getDb();
  try {
    const revision = execute(db, member, body.data.expectedRevision, body.data.command);
    announceRevision(revision);
    return reply({ snapshot: getSnapshot(db) });
  } catch (error) {
    if (error instanceof ConflictError) return reply({ error: error.message, snapshot: getSnapshot(db) }, 409);
    if (error instanceof ProceduralError) return reply({ error: error.message, snapshot: getSnapshot(db) }, 422);
    throw error;
  }
}
