import { kickAi } from "@/server/ai/queue";
import { suggestions } from "@/server/ai/service";
import { getDb } from "@/server/db/client";
import { asBoard, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const documentId = Number(new URL(request.url).searchParams.get("documentId"));
  if (!Number.isInteger(documentId) || documentId < 1) return reply({ error: "Name a document." }, 400);
  const db = getDb();
  void kickAi(db);
  return reply(suggestions(db, documentId));
}
