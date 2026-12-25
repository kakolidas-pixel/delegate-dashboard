import { MarkRead } from "@/lib/crisis/notices";
import { markRead } from "@/server/crisis/notices";
import { getDb } from "@/server/db/client";
import { asCrisisDelegate, readJson, reply } from "@/server/portal/http";

export async function POST(request: Request) {
  const who = await asCrisisDelegate(request);
  if (who instanceof Response) return who;
  const body = await readJson(request, 128 * 1024);
  if (body instanceof Response) return body;
  const command = MarkRead.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  markRead(getDb(), who, command.data.keys);
  return reply({ ok: true });
}
