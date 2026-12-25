import { z } from "zod";
import { getDb } from "@/server/db/client";
import { resolutionView } from "@/server/portal/delegate";
import { asDelegate, refused, reply } from "@/server/portal/http";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await asDelegate(request);
  if (who instanceof Response) return who;
  const id = z.coerce.number().int().positive().safeParse((await params).id);
  if (!id.success) return reply({ error: "That resolution is not available." }, 404);
  try {
    return reply(resolutionView(getDb(), who, id.data));
  } catch (error) {
    return refused(error);
  }
}
