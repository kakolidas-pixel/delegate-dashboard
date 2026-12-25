import { z } from "zod";
import type { Viewer } from "@/lib/crisis/visibility";
import { CrisisError } from "@/server/crisis/errors";
import { inspect } from "@/server/crisis/inspect";
import { getDb } from "@/server/db/client";
import { asBoard, reply } from "@/server/portal/http";

const Query = z.object({
  type: z.enum(["record", "nation", "document", "case", "package"]),
  id: z.string().regex(/^[0-9a-f-]{1,36}$/),
  as: z.union([z.literal(""), z.literal("public"), z.string().regex(/^[1-9]\d{0,8}$/)]).default(""),
});

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const query = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return reply({ error: "That request was not understood." }, 400);
  const { type, id, as } = query.data;
  const viewer: Viewer | null = as === "public" ? { kind: "public" } : as ? { kind: "delegation", id: Number(as) } : null;
  try {
    return reply(inspect(getDb(), { type, id }, viewer));
  } catch (error) {
    if (!(error instanceof CrisisError)) throw error;
    return reply({ error: viewer ? "This audience is sent nothing about that." : error.message }, error.status);
  }
}
