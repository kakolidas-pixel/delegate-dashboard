import { z } from "zod";
import { getDb } from "@/server/db/client";
import { kickQueue } from "@/server/documents/queue";
import { DocumentError, listDocuments, submitDocument } from "@/server/documents/service";
import { MAX_BYTES, UploadRefused } from "@/server/documents/storage";
import { INGRESS_HEADER, isSameOrigin } from "@/server/ingress";
import { announceDocuments } from "@/server/realtime/bus";
import { currentPrincipal } from "@/server/web";

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!(await currentPrincipal("eb"))) return reply({ error: "Your sign-in has ended. Sign in again." }, 401);
  return reply({ documents: listDocuments(getDb()) });
}

/** Submission of one PDF by a Board member. */
export async function POST(request: Request) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) return reply({ error: "Cross-origin request refused." }, 403);
  const member = await currentPrincipal("eb");
  if (!member) return reply({ error: "Your sign-in has ended. Sign in again." }, 401);
  // Refused on the declared length, before any of the body is held in memory.
  if (!(Number(request.headers.get("content-length") ?? NaN) <= MAX_BYTES + 64 * 1024)) return reply({ error: `The file is over ${MAX_BYTES / 1024 / 1024} MB.` }, 413);

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const agendaId = z.coerce.number().int().positive().safeParse(form?.get("agendaId"));
  if (!(file instanceof File) || !agendaId.success) return reply({ error: "Choose a PDF and an agenda." }, 400);

  const db = getDb();
  try {
    const id = submitDocument(db, member, { name: file.name, type: file.type, data: new Uint8Array(await file.arrayBuffer()) }, agendaId.data);
    announceDocuments();
    void kickQueue(db);
    return reply({ id }, 201);
  } catch (error) {
    if (error instanceof UploadRefused || error instanceof DocumentError) return reply({ error: error.message }, 422);
    throw error;
  }
}
