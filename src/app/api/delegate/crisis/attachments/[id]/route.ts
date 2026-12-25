import { z } from "zod";
import { delegateAttachment, fileResponse } from "@/server/crisis/attachments";
import { getDb } from "@/server/db/client";
import { asCrisisDelegate } from "@/server/portal/http";

/** One answer for a file that does not exist and one this delegation may not have. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await asCrisisDelegate(request);
  if (who instanceof Response) return who;
  const id = z.uuid().safeParse((await params).id);
  const file = id.success ? delegateAttachment(getDb(), who.id, id.data, Date.now(), "rehearsal" in who ? who.rehearsal : undefined) : null;
  return file ? fileResponse(file) : new Response("Not found", { status: 404 });
}
