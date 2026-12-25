import { z } from "zod";
import { loginEB } from "@/server/auth/login";
import { createRateLimiter } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { clientKey, readForm, seeOther, sessionCookie } from "@/server/web";

const limiter = createRateLimiter(10, 5 * 60_000);
const Body = z.object({ username: z.string().trim().min(1).max(80), password: z.string().min(1).max(200) });

export async function POST(request: Request) {
  const form = await readForm(request, { privateOnly: true });
  if (form instanceof Response) return form;
  const body = Body.safeParse(Object.fromEntries(form));
  if (!body.success) return seeOther("/login?error=refused");
  const key = `${clientKey(request)}|${body.data.username}`;
  if (limiter.isBlocked(key)) return seeOther("/login?error=wait");
  const token = loginEB(getDb(), body.data.username, body.data.password);
  if (!token) {
    limiter.fail(key);
    return seeOther("/login?error=refused");
  }
  return seeOther("/chamber", sessionCookie("eb", token, request));
}
