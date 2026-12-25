import { AmendmentSubmission } from "@/lib/amendment";
import { createRateLimiter } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { submitAmendment } from "@/server/portal/amendments";
import { asDelegate, readJson, refused, reply } from "@/server/portal/http";
import { announceDocuments } from "@/server/realtime/bus";

const limiter = createRateLimiter(30, 60_000);

export async function POST(request: Request) {
  const who = await asDelegate(request);
  if (who instanceof Response) return who;
  const key = String(who.id);
  if (limiter.isBlocked(key)) return reply({ error: "Too many proposals in a minute. Wait, then try again." }, 429);
  limiter.fail(key);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const input = AmendmentSubmission.safeParse(body.value);
  if (!input.success) return reply({ error: input.error.issues[0]?.message ?? "That request was not understood." }, 400);
  try {
    const id = submitAmendment(getDb(), who, input.data);
    announceDocuments();
    return reply({ id }, 201);
  } catch (error) {
    return refused(error);
  }
}
