/**
 * The original PDF, byte for byte. A Board member may fetch any of them. A
 * display may fetch only the one the Board has on the wall, while it is there.
 */
import { z } from "zod";
import { getDb } from "@/server/db/client";
import { DocumentError, originalFile } from "@/server/documents/service";
import { getProgramme } from "@/server/display";
import { INGRESS_HEADER } from "@/server/ingress";
import { currentPrincipal } from "@/server/web";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  const id = z.coerce.number().int().positive().safeParse((await params).id);
  if (!id.success) return new Response("Not found", { status: 404 });
  const db = getDb();
  if (!(await currentPrincipal("eb"))) {
    if (!(await currentPrincipal("display"))) return new Response("Not signed in", { status: 401 });
    const content = getProgramme(db).scene.content;
    if (content.kind !== "original_pdf" || content.src !== `/api/documents/${id.data}/file`) return new Response("Not found", { status: 404 });
  }
  try {
    const { data, reference } = originalFile(db, id.data);
    const disposition = new URL(request.url).searchParams.has("download") ? "attachment" : "inline";
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${reference.replaceAll("/", "-")}.pdf"`,
        "Content-Length": String(data.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof DocumentError) return new Response(error.message, { status: error.status });
    throw error;
  }
}
