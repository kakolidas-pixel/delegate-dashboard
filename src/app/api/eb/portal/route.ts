import { getDb } from "@/server/db/client";
import { portalUrl } from "@/server/display";
import { executePortal, PortalCommand, PortalError, readControls } from "@/server/portal/controls";
import { asBoard, readJson, refused, reply } from "@/server/portal/http";
import { announceDocuments } from "@/server/realtime/bus";

export async function GET(request: Request) {
  const member = await asBoard(request);
  return member instanceof Response ? member : reply({ controls: readControls(getDb()), url: portalUrl() });
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const command = PortalCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  try {
    const issued = executePortal(db, member, command.data);
    announceDocuments();
    return reply({ controls: readControls(db), url: portalUrl(), issued });
  } catch (error) {
    if (error instanceof PortalError) return reply({ error: error.message, controls: readControls(db), url: portalUrl() }, error.status);
    return refused(error);
  }
}
