import { getDb } from "@/server/db/client";
import { PortalError } from "@/server/portal/controls";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDocuments } from "@/server/realtime/bus";
import { executeVote, VoteCommand, voteBoard } from "@/server/voting/service";

export async function GET(request: Request) {
  const member = await asBoard(request);
  return member instanceof Response ? member : reply(voteBoard(getDb()));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const command = VoteCommand.safeParse(body.value);
  if (!command.success) return reply({ error: command.error.issues[0]?.message ?? "That request was not understood." }, 400);
  const db = getDb();
  try {
    executeVote(db, member, command.data);
    announceDocuments();
    return reply(voteBoard(db));
  } catch (error) {
    if (error instanceof PortalError) return reply({ error: error.message, ...voteBoard(db) }, error.status);
    throw error;
  }
}
