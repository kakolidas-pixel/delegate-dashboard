import { z } from "zod";
import { AdjudicationCommand } from "@/lib/crisis/adjudication";
import { kickAi } from "@/server/ai/queue";
import { crisisSuggestions } from "@/server/crisis/assist";
import { adjudicate, adjudicationDesk } from "@/server/crisis/adjudication";
import { editorPage } from "@/server/crisis/editor";
import { CrisisError } from "@/server/crisis/errors";
import { markPresent } from "@/server/crisis/presence";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDisplay } from "@/server/realtime/bus";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const query = new URL(request.url).searchParams;
  const caseId = z.uuid().safeParse(query.get("case")).data ?? null;
  markPresent({ memberId: member.id, name: member.name, caseId, editing: query.has("editing") });
  const db = getDb();
  // Never awaited: the laptop may be absent.
  void kickAi(db);
  return reply({ ...adjudicationDesk(db, member), ai: crisisSuggestions(db, caseId) });
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request, 100 * 1024);
  if (body instanceof Response) return body;
  const command = AdjudicationCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  const { instanceId } = editorPage(db);
  if (!instanceId) return reply({ error: "No crisis has been activated." }, 409);
  try {
    const done = adjudicate(db, member, instanceId, command.data);
    // A recorded decision is a world change like any other.
    if (command.data.type === "case.decide") announceDisplay();
    return reply({ ...adjudicationDesk(db, member), ai: crisisSuggestions(db, done.caseId ?? null), ...done });
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
