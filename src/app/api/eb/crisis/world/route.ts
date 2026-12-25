import { CrisisError } from "@/server/crisis/errors";
import { edit, EditorCommand, editorPage, history } from "@/server/crisis/editor";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDisplay } from "@/server/realtime/bus";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const query = new URL(request.url).searchParams;
  const db = getDb();
  const entity = query.get("history");
  if (entity) {
    const { instanceId } = editorPage(db);
    return reply(instanceId ? history(db, instanceId, entity) : []);
  }
  return reply(editorPage(db, { as: query.get("as"), draft: query.get("draft") }));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  // An outline of two thousand corners is larger than an ordinary command.
  const body = await readJson(request, 256 * 1024);
  if (body instanceof Response) return body;
  const command = EditorCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  try {
    const { draft, published } = edit(db, member, command.data);
    if (published) announceDisplay();
    return reply(editorPage(db, { draft }));
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
