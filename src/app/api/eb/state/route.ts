import { getDb } from "@/server/db/client";
import { getSnapshot } from "@/server/proceedings";
import { currentPrincipal } from "@/server/web";

export async function GET() {
  if (!(await currentPrincipal("eb"))) return new Response("Not signed in", { status: 401 });
  return Response.json(getSnapshot(getDb()), { headers: { "Cache-Control": "no-store" } });
}
