import { BroadcastCommand } from "@/lib/crisis/broadcast";
import { broadcastCommand, broadcastDesk } from "@/server/crisis/broadcast";
import { CrisisError } from "@/server/crisis/errors";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDisplay, listDisplays } from "@/server/realtime/bus";

const desk = () => ({ desk: broadcastDesk(getDb()), screens: listDisplays().map((d) => d.name) });

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  return reply(desk());
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request, 16 * 1024);
  if (body instanceof Response) return body;
  const command = BroadcastCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  try {
    broadcastCommand(getDb(), member, command.data);
    if (command.data.type !== "preview.save") announceDisplay();
    return reply(desk());
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message, ...desk() }, error.status);
    throw error;
  }
}
