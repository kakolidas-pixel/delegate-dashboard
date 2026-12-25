import { BoardCommand } from "@/lib/crisis/documents";
import { boardCommand, boardDesk } from "@/server/crisis/diplomacy";
import { editorPage } from "@/server/crisis/editor";
import { CrisisError } from "@/server/crisis/errors";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDisplay } from "@/server/realtime/bus";

export async function GET(request: Request) {
  const member = await asBoard(request);
  return member instanceof Response ? member : reply(boardDesk(getDb()));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request, 100 * 1024);
  if (body instanceof Response) return body;
  const command = BoardCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  const { instanceId } = editorPage(db);
  if (!instanceId) return reply({ error: "No crisis has been activated." }, 409);
  try {
    boardCommand(db, member, instanceId, command.data);
    announceDisplay();
    return reply(boardDesk(db));
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
