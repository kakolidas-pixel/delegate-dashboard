import { getProgramme } from "@/server/display";
import { getDb } from "@/server/db/client";
import { currentPrincipal } from "@/server/web";

/** The public projection only. Paired displays and Board members, on the private listener. */
export async function GET() {
  if (!((await currentPrincipal("display")) ?? (await currentPrincipal("eb")))) return new Response("Not paired", { status: 401 });
  return Response.json(getProgramme(getDb()), { headers: { "Cache-Control": "no-store" } });
}
