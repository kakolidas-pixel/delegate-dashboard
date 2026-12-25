import { DelegateCommand } from "@/lib/crisis/documents";
import { createRateLimiter } from "@/server/auth/rate-limit";
import { delegateCommand, delegateDesk } from "@/server/crisis/documents";
import { CrisisError } from "@/server/crisis/errors";
import { getDb } from "@/server/db/client";
import { asCrisisDelegate, readJson, reply } from "@/server/portal/http";
import { announceDisplay } from "@/server/realtime/bus";

// Autosave is frequent; this stops only a runaway.
const limiter = createRateLimiter(120, 60_000);

export async function GET(request: Request) {
  const who = await asCrisisDelegate(request);
  return who instanceof Response ? who : reply(delegateDesk(getDb(), who));
}

export async function POST(request: Request) {
  const who = await asCrisisDelegate(request);
  if (who instanceof Response) return who;
  const key = String(who.id);
  if (limiter.isBlocked(key)) return reply({ error: "Too many changes in a minute. Wait, then try again." }, 429);
  limiter.fail(key);
  // Room for the longest document with its formatting.
  const body = await readJson(request, 200 * 1024);
  if (body instanceof Response) return body;
  const command = DelegateCommand.safeParse(body.value);
  if (!command.success) return reply({ error: command.error.issues[0]?.message ?? "That request was not understood." }, 400);
  const db = getDb();
  try {
    const done = delegateCommand(db, who, command.data);
    if (command.data.type !== "save" && command.data.type !== "create") announceDisplay();
    return reply({ ...done, desk: delegateDesk(db, who) });
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
