import { z } from "zod";
import { pairDisplay } from "@/server/auth/login";
import { createRateLimiter } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { clientKey, readForm, seeOther, sessionCookie } from "@/server/web";

const limiter = createRateLimiter(10, 5 * 60_000);
const Body = z.object({ key: z.string().trim().min(1).max(40) });

export async function POST(request: Request) {
  const form = await readForm(request, { privateOnly: true });
  if (form instanceof Response) return form;
  const body = Body.safeParse(Object.fromEntries(form));
  if (!body.success) return seeOther("/display?error=refused");
  const client = clientKey(request);
  if (limiter.isBlocked(client)) return seeOther("/display?error=wait");
  const token = pairDisplay(getDb(), body.data.key);
  if (!token) {
    limiter.fail(client);
    return seeOther("/display?error=refused");
  }
  return seeOther("/display", sessionCookie("display", token, request));
}
