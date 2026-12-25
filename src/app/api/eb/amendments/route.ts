import { getDb } from "@/server/db/client";
import { AmendmentCommand, boardLedger, executeAmendment } from "@/server/legislation/board";
import { PortalError } from "@/server/portal/controls";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDocuments } from "@/server/realtime/bus";

export async function GET(request: Request) {
  const member = await asBoard(request);
  return member instanceof Response ? member : reply(boardLedger(getDb()));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const command = AmendmentCommand.safeParse(body.value);
  if (!command.success) return reply({ error: command.error.issues[0]?.message ?? "That request was not understood." }, 400);
  const db = getDb();
  try {
    executeAmendment(db, member, command.data);
    announceDocuments();
    return reply(boardLedger(db));
  } catch (error) {
    if (error instanceof PortalError) return reply({ error: error.message, ...boardLedger(db) }, error.status);
    throw error;
  }
}
