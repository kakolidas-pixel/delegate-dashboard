import { z } from "zod";
import { layout, toText } from "@/lib/resolution/export";
import { getDb } from "@/server/db/client";
import { DocumentError, getDocument } from "@/server/documents/service";
import { INGRESS_HEADER } from "@/server/ingress";
import { currentPrincipal } from "@/server/web";

const Query = z.object({ format: z.enum(["json", "txt"]).default("json"), version: z.coerce.number().int().positive().optional() });

/** The verified text of one version. Drafts under verification are not exported. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (request.headers.get(INGRESS_HEADER) !== "private") return new Response("Not found", { status: 404 });
  if (!(await currentPrincipal("eb"))) return new Response("Not signed in", { status: 401 });
  const id = z.coerce.number().int().positive().safeParse((await params).id);
  const query = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!id.success || !query.success) return new Response("Not found", { status: 404 });
  try {
    const doc = getDocument(getDb(), id.data);
    const version = query.data.version ? doc.versions.find((v) => v.number === query.data.version) : doc.versions.at(-1);
    if (!version) return new Response("No verified version to export", { status: 409 });
    const name = `${doc.reference.replaceAll("/", "-")}-v${version.number}.${query.data.format}`;
    const body =
      query.data.format === "txt"
        ? toText(layout(version.content, (d) => doc.roster.find((r) => r.id === d)?.name))
        : JSON.stringify(
            {
              reference: doc.reference,
              version: version.number,
              approvedBy: version.approvedBy,
              approvedAt: new Date(version.approvedAt).toISOString(),
              original: { fileName: doc.originalName, sha256: doc.sha256 },
              resolution: version.content,
            },
            null,
            2,
          );
    return new Response(body, {
      headers: {
        "Content-Type": `${query.data.format === "txt" ? "text/plain" : "application/json"}; charset=utf-8`,
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof DocumentError) return new Response(error.message, { status: error.status });
    throw error;
  }
}
