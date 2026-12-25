import { archive } from "@/server/crisis/archive";
import { getDb } from "@/server/db/client";
import { asBoard, reply } from "@/server/portal/http";

/** The archive. */
export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const query = new URL(request.url).searchParams;
  const before = Number(query.get("before")) || undefined;
  return reply(archive(getDb(), { q: (query.get("q") ?? "").slice(0, 100), before }));
}
