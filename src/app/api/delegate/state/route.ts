import { getDb } from "@/server/db/client";
import { portalState } from "@/server/portal/delegate";
import { asDelegate, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const who = await asDelegate(request);
  return who instanceof Response ? who : reply(portalState(getDb(), who));
}
