import { z } from "zod";
import { loginDelegate } from "@/server/auth/login";
import { createRateLimiter } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { clientKey, readForm, seeOther, sessionCookie } from "@/server/web";

// Generous: a whole committee may share one public address.
const limiter = createRateLimiter(60, 5 * 60_000);
const Body = z.object({ code: z.string().trim().min(1).max(40) });

export async function POST(request: Request) {
  const form = await readForm(request, { privateOnly: false });
  if (form instanceof Response) return form;
  const body = Body.safeParse(Object.fromEntries(form));
  if (!body.success) return seeOther("/delegate?error=refused");
  const key = clientKey(request);
  if (limiter.isBlocked(key)) return seeOther("/delegate?error=wait");
  const token = loginDelegate(getDb(), body.data.code);
  if (!token) {
    limiter.fail(key);
    return seeOther("/delegate?error=refused");
  }
  return seeOther("/delegate", sessionCookie("delegate", token, request));
}
