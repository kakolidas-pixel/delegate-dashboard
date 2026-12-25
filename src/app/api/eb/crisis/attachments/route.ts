import { addAttachment, boardAttachment, fileResponse, listAttachments, MAX_ATTACHMENT } from "@/server/crisis/attachments";
import { editorPage } from "@/server/crisis/editor";
import { CrisisError } from "@/server/crisis/errors";
import { getDb } from "@/server/db/client";
import { asBoard, reply } from "@/server/portal/http";

/** The files of the current crisis. `?id=` downloads one. */
export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const db = getDb();
  const { instanceId } = editorPage(db);
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return reply(instanceId ? listAttachments(db, instanceId) : []);
  const file = instanceId ? boardAttachment(db, instanceId, id) : null;
  return file ? fileResponse(file) : new Response("Not found", { status: 404 });
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  // Refused on the declared length, before any of the body is held in memory.
  if (!(Number(request.headers.get("content-length") ?? NaN) <= MAX_ATTACHMENT + 64 * 1024)) return reply({ error: `Attach a file of up to ${MAX_ATTACHMENT / 1024 / 1024} MB.` }, 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return reply({ error: "Choose a file." }, 400);
  const db = getDb();
  const { instanceId } = editorPage(db);
  if (!instanceId) return reply({ error: "No crisis has been activated." }, 409);
  try {
    return reply(addAttachment(db, member, instanceId, { name: file.name, data: new Uint8Array(await file.arrayBuffer()) }), 201);
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
