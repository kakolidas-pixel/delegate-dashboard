import { z } from "zod";
import { PublicationCommand } from "@/lib/crisis/publication";
import type { Viewer } from "@/lib/crisis/visibility";
import { CrisisError } from "@/server/crisis/errors";
import { deskInstance, previewPackage, publicationCommand, publicationDesk } from "@/server/crisis/publication";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { announceDisplay } from "@/server/realtime/bus";

const Audience = z.union([z.literal("board"), z.literal("public"), z.string().regex(/^[1-9]\d{0,8}$/)]);

/** The desk, or with `package` and `as`, what one audience would receive from it. */
export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const db = getDb();
  const query = new URL(request.url).searchParams;
  const packageId = query.get("package");
  if (!packageId) return reply(publicationDesk(db));
  const instance = deskInstance(db);
  const as = Audience.safeParse(query.get("as"));
  // An audience not understood is shown nothing, never everything.
  if (!instance || !z.uuid().safeParse(packageId).success || !as.success) return reply({ error: "That request was not understood." }, 400);
  const viewer: Viewer | null = as.data === "board" ? null : as.data === "public" ? { kind: "public" } : { kind: "delegation", id: Number(as.data) };
  try {
    return reply(previewPackage(db, instance.id, packageId, viewer));
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request, 100 * 1024);
  if (body instanceof Response) return body;
  const command = PublicationCommand.safeParse(body.value);
  if (!command.success) return reply({ error: "That request was not understood." }, 400);
  const db = getDb();
  const instance = deskInstance(db);
  if (!instance) return reply({ error: "No crisis has been activated." }, 409);
  try {
    const done = publicationCommand(db, member, instance.id, command.data);
    if (done.published) announceDisplay();
    return reply({ desk: publicationDesk(db), ...done });
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
