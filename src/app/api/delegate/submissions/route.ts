import { createRateLimiter } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { kickQueue } from "@/server/documents/queue";
import { MAX_BYTES } from "@/server/documents/storage";
import { submitDelegatePdf } from "@/server/portal/delegate";
import { asDelegate, refused, reply } from "@/server/portal/http";
import { announceDocuments } from "@/server/realtime/bus";

// Every attempt counts: each one holds a whole file in memory.
const limiter = createRateLimiter(10, 60_000);

export async function POST(request: Request) {
  const who = await asDelegate(request);
  if (who instanceof Response) return who;
  const key = String(who.id);
  if (limiter.isBlocked(key)) return reply({ error: "Too many uploads in a minute. Wait, then try again." }, 429);
  limiter.fail(key);
  // Refused on the declared length, before any of the body is held in memory.
  if (!(Number(request.headers.get("content-length") ?? NaN) <= MAX_BYTES + 64 * 1024)) return reply({ error: `The file is over ${MAX_BYTES / 1024 / 1024} MB.` }, 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return reply({ error: "Choose a PDF." }, 400);

  const db = getDb();
  try {
    const receipt = submitDelegatePdf(db, who, { name: file.name, type: file.type, data: new Uint8Array(await file.arrayBuffer()) });
    announceDocuments();
    void kickQueue(db);
    return reply({ receipt }, 201);
  } catch (error) {
    return refused(error);
  }
}
