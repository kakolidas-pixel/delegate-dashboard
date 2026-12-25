import { z } from "zod";
import { fileResponse, MAX_ATTACHMENT } from "@/server/crisis/attachments";
import { CrisisError } from "@/server/crisis/errors";
import { addAsset, assetBytes, assetsOf } from "@/server/crisis/scenario-assets";
import { getDb } from "@/server/db/client";
import { asBoard, reply } from "@/server/portal/http";

export async function GET(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const query = new URL(request.url).searchParams;
  const asset = assetsOf(getDb(), query.get("scenarioId") ?? "").find((a) => a.id === query.get("id"));
  const data = asset && assetBytes(asset);
  return data ? fileResponse({ name: asset.name, mime: asset.mime, data }) : new Response("Not found", { status: 404 });
}

const Fields = z.object({ scenarioId: z.uuid(), expectedRevision: z.coerce.number().int().min(1) });

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  if (!(Number(request.headers.get("content-length") ?? NaN) <= MAX_ATTACHMENT + 64 * 1024)) return reply({ error: `Attach a file of up to ${MAX_ATTACHMENT / 1024 / 1024} MB.` }, 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const fields = Fields.safeParse(Object.fromEntries(form ?? []));
  if (!(file instanceof File) || !fields.success) return reply({ error: "Choose a file." }, 400);
  try {
    return reply(addAsset(getDb(), member, fields.data.scenarioId, fields.data.expectedRevision, { name: file.name, data: new Uint8Array(await file.arrayBuffer()) }), 201);
  } catch (error) {
    if (error instanceof CrisisError) return reply({ error: error.message }, error.status);
    throw error;
  }
}
