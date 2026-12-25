import { z } from "zod";
import { CrisisError } from "@/server/crisis/errors";
import { exportScenario } from "@/server/crisis/scenario-package";
import { getDb } from "@/server/db/client";
import { asBoard, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const id = z.uuid().safeParse(new URL(request.url).searchParams.get("id"));
  if (!id.success) return reply({ error: "That request was not understood." }, 400);
  try {
    const pack = exportScenario(getDb(), member, id.data);
    const name = pack.title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "scenario";
    return new Response(JSON.stringify(pack), {
      headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${name}.scenario.json"`, "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
