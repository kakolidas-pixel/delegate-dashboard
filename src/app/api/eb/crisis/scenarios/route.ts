import { MAX_PACKAGE_BYTES, ScenarioCommand } from "@/lib/crisis/scenario";
import { CrisisError } from "@/server/crisis/errors";
import { closeRehearsal, openRehearsal, resetRehearsal, testAccess } from "@/server/crisis/rehearsal";
import { removeAsset } from "@/server/crisis/scenario-assets";
import { scenarioDesk } from "@/server/crisis/scenario-desk";
import { importScenario } from "@/server/crisis/scenario-package";
import { createScenario, duplicateScenario, importNational, putScenarioItem, removeScenarioItem, updateScenario } from "@/server/crisis/scenarios";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { sessionCookie } from "@/server/web";

const deskOf = (request: Request, id?: string) => {
  const query = new URL(request.url).searchParams;
  return scenarioDesk(getDb(), { id: id ?? query.get("id"), as: query.get("as") });
};

export async function GET(request: Request) {
  const member = await asBoard(request);
  return member instanceof Response ? member : reply(deskOf(request));
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  // A package carries its files, so this body may be large. Only a signed-in chair reaches here.
  const body = await readJson(request, Math.ceil(MAX_PACKAGE_BYTES * 1.05));
  if (body instanceof Response) return body;
  const parsed = ScenarioCommand.safeParse(body.value);
  if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? "That request was not understood." }, 400);
  const command = parsed.data;
  const db = getDb();
  try {
    let selected: string | undefined;
    let cookie: string | null | undefined;
    switch (command.type) {
      case "scenario.create":
        selected = createScenario(db, member, command.title, command.description);
        break;
      case "scenario.duplicate":
        selected = duplicateScenario(db, member, command.scenarioId, command.title);
        break;
      case "scenario.update":
        updateScenario(db, member, command.scenarioId, command.expectedRevision, command);
        break;
      case "narrative.save":
        updateScenario(db, member, command.scenarioId, command.expectedRevision, { narrative: command.narrative });
        break;
      case "item.save":
        putScenarioItem(db, member, command.scenarioId, command.expectedRevision, command.item);
        break;
      case "item.remove":
        removeScenarioItem(db, member, command.scenarioId, command.expectedRevision, command.itemId);
        break;
      case "national.import":
        importNational(db, member, command.scenarioId, command.expectedRevision, command.delegationId, command.package);
        break;
      case "asset.remove":
        removeAsset(db, member, command.scenarioId, command.expectedRevision, command.assetId);
        break;
      case "package.import":
        selected = importScenario(db, member, command.package, command.delegationMap);
        break;
      case "rehearsal.open":
        openRehearsal(db, member, command.scenarioId, command.simulationStart, command.rate);
        break;
      case "rehearsal.reset":
        resetRehearsal(db, member, command.instanceId, command.from);
        break;
      case "rehearsal.close":
        closeRehearsal(db, member, command.instanceId);
        break;
      case "rehearsal.access":
        cookie = testAccess(db, member, command.instanceId, command.delegationId);
        break;
      case "rehearsal.leave":
        cookie = null;
        break;
    }
    const response = reply({ ...deskOf(request, selected), created: selected });
    if (cookie !== undefined) response.headers.append("Set-Cookie", sessionCookie("rehearsal", cookie, request));
    return response;
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
