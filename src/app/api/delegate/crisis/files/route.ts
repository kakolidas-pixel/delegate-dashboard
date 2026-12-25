import { createRateLimiter } from "@/server/auth/rate-limit";
import { MAX_ATTACHMENT } from "@/server/crisis/attachments";
import { uploadDelegateFile } from "@/server/crisis/documents";
import { CrisisError } from "@/server/crisis/errors";
import { getDb } from "@/server/db/client";
import { asCrisisDelegate, reply } from "@/server/portal/http";

const limiter = createRateLimiter(10, 60_000);

export async function POST(request: Request) {
  const who = await asCrisisDelegate(request);
  if (who instanceof Response) return who;
  const key = String(who.id);
  if (limiter.isBlocked(key)) return reply({ error: "Too many uploads in a minute. Wait, then try again." }, 429);
  limiter.fail(key);
  // Refused on the declared length, before any of the body is held in memory.
  if (!(Number(request.headers.get("content-length") ?? NaN) <= MAX_ATTACHMENT + 64 * 1024)) return reply({ error: `Attach a file of up to ${MAX_ATTACHMENT / 1024 / 1024} MB.` }, 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return reply({ error: "Choose a file." }, 400);
  try {
    return reply(uploadDelegateFile(getDb(), who, { name: file.name, data: new Uint8Array(await file.arrayBuffer()) }), 201);
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
