import { kickAi, probe, probeIfStale } from "@/server/ai/queue";
import { AiCommand, AiRefusal, aiStatus, executeAi } from "@/server/ai/service";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const db = getDb();
  // Neither waits for the laptop.
  probeIfStale(db);
  void kickAi(db);
  return reply(aiStatus(db));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const command = AiCommand.safeParse(body.value);
  if (!command.success) return reply({ error: command.error.issues[0]?.message ?? "That request was not understood." }, 400);
  const db = getDb();
  try {
    let message: string;
    if (command.data.type === "test") {
      const result = await probe(db);
      message = result.ok ? `Connected to Ollama ${result.version} in ${result.latencyMs} ms.` : result.error;
    } else message = executeAi(db, member, command.data);
    void kickAi(db);
    return reply({ ...aiStatus(db), message });
  } catch (error) {
    if (error instanceof AiRefusal) return reply({ ...aiStatus(db), error: error.message }, error.status);
    throw error;
  }
}
