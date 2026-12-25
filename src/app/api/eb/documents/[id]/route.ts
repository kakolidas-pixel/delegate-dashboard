import { z } from "zod";
import { getDb } from "@/server/db/client";
import { kickQueue } from "@/server/documents/queue";
import { DocumentCommand, DocumentError, executeDocument, getDocument } from "@/server/documents/service";
import { INGRESS_HEADER, isSameOrigin } from "@/server/ingress";
import { announceDocuments } from "@/server/realtime/bus";
import { currentPrincipal } from "@/server/web";

const LIMIT = 2 * 1024 * 1024;
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const Id = z.coerce.number().int().positive();
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!(await currentPrincipal("eb"))) return reply({ error: "Your sign-in has ended. Sign in again." }, 401);
  const id = Id.safeParse((await params).id);
  if (!id.success) return reply({ error: "That document does not exist." }, 404);
  try {
    return reply({ document: getDocument(getDb(), id.data) });
  } catch (error) {
    if (error instanceof DocumentError) return reply({ error: error.message }, error.status);
    throw error;
  }
}

export async function POST(request: Request, { params }: Context) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return reply({ error: "Cross-origin request refused." }, 403);
  const member = await currentPrincipal("eb");
  if (!member) return reply({ error: "Your sign-in has ended. Sign in again." }, 401);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return reply({ error: "Send JSON." }, 415);
  if (!(Number(request.headers.get("content-length") ?? NaN) <= LIMIT)) return reply({ error: "Request too large." }, 413);
  const id = Id.safeParse((await params).id);
  const command = DocumentCommand.safeParse(await request.json().catch(() => null));
  if (!id.success || !command.success) return reply({ error: command.error?.issues[0]?.message ?? "That request was not understood." }, 400);

  const db = getDb();
  try {
    executeDocument(db, member, id.data, command.data);
    announceDocuments();
    if (command.data.type === "retry") void kickQueue(db);
    return reply({ document: getDocument(db, id.data) });
  } catch (error) {
    if (error instanceof DocumentError)
      return reply({ error: error.message, ...(error.status !== 404 && { document: getDocument(db, id.data) }) }, error.status);
    throw error;
  }
}
