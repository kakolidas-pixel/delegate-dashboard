import { createRateLimiter } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { asDelegate, readJson, refused, reply } from "@/server/portal/http";
import { announceDocuments } from "@/server/realtime/bus";
import { BallotSubmission, castBallot } from "@/server/voting/ballot";

const limiter = createRateLimiter(30, 60_000);

export async function POST(request: Request) {
  const who = await asDelegate(request);
  if (who instanceof Response) return who;
  const key = String(who.id);
  if (limiter.isBlocked(key)) return reply({ error: "Too many attempts in a minute. Wait, then try again." }, 429);
  limiter.fail(key);
  const body = await readJson(request, 1024);
  if (body instanceof Response) return body;
  const input = BallotSubmission.safeParse(body.value);
  if (!input.success) return reply({ error: "That request was not understood." }, 400);
  try {
    castBallot(getDb(), who, input.data);
    announceDocuments();
    return reply({ cast: true }, 201);
  } catch (error) {
    return refused(error);
  }
}
