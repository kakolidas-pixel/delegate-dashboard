import { editorPage } from "@/server/crisis/editor";
import { CrisisError } from "@/server/crisis/errors";
import { RegistryCommand, registryEdit } from "@/server/crisis/registry";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";

/** Writes to a draft only. Reading, publishing and discarding go through the world endpoint. */
export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request, 256 * 1024);
  if (body instanceof Response) return body;
  const command = RegistryCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  try {
    registryEdit(db, member, command.data);
    return reply(editorPage(db, { draft: command.data.draftId }));
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
