import { search } from "@/server/crisis/search";
import { getDb } from "@/server/db/client";
import { asBoard, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  return reply(search(getDb(), (new URL(request.url).searchParams.get("q") ?? "").slice(0, 100)));
}
