import { cabinetState, stateTag } from "@/server/crisis/notices";
import { getDb } from "@/server/db/client";
import { asCrisisDelegate, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const who = await asCrisisDelegate(request);
  if (who instanceof Response) return who;
  const state = cabinetState(getDb(), who);
  const tag = stateTag(state);
  // Nothing new: spare a slow connection and a slow device the whole world again.
  if (new URL(request.url).searchParams.get("tag") === tag) return reply({ tag, unchanged: true });
  return reply({ tag, ...state });
}
