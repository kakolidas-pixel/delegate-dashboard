import { DirectorateCommand } from "@/lib/crisis/directorate";
import { WORKSPACES } from "@/lib/crisis/sections";
import { directorateStatus, savePreferences, setStage, takeSeat } from "@/server/crisis/directorate";
import { CrisisError } from "@/server/crisis/errors";
import { runBackup } from "@/server/crisis/health";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const at = new URL(request.url).searchParams.get("at");
  const workspace = WORKSPACES.find((w) => w.slug === at);
  if (workspace) takeSeat(member, workspace.label);
  return reply(directorateStatus(getDb(), member));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request, 4096);
  if (body instanceof Response) return body;
  const command = DirectorateCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  try {
    if (command.data.type === "stage.set") setStage(db, member, command.data.instanceId, command.data.stage, command.data.expectedRevision);
    else if (command.data.type === "prefs.save") savePreferences(db, member.id, command.data.prefs);
    else await runBackup(db, member);
    return reply(directorateStatus(db, member));
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
