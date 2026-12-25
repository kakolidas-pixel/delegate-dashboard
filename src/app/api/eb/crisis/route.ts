import { z } from "zod";
import type { Viewer } from "@/lib/crisis/visibility";
import { CrisisError } from "@/server/crisis/errors";
import { activate, control, CrisisCommand } from "@/server/crisis/instance";
import { boardView } from "@/server/crisis/view";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDisplay } from "@/server/realtime/bus";

const Perspective = z.union([z.literal("public").transform((): Viewer => ({ kind: "public" })), z.coerce.number().int().positive().transform((id): Viewer => ({ kind: "delegation", id }))]);
const perspectiveOf = (request: Request) => Perspective.safeParse(new URL(request.url).searchParams.get("as")).data ?? null;

export async function GET(request: Request) {
  const member = await asBoard(request);
  return member instanceof Response ? member : reply(boardView(getDb(), perspectiveOf(request)));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const command = CrisisCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  try {
    if (command.data.type === "activate") {
      const { scenarioId, mode, simulationStart, rate, running } = command.data;
      activate(db, member, { scenarioId, mode, simulationStart, rate, running });
    } else control(db, member, command.data);
    announceDisplay();
    return reply(boardView(db, perspectiveOf(request)));
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
