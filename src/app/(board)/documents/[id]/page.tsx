import { notFound } from "next/navigation";
import { z } from "zod";
import { Workspace } from "@/components/documents/Workspace";
import { getDb } from "@/server/db/client";
import { DocumentError, getDocument } from "@/server/documents/service";
import { requireEB } from "@/server/web";

export const metadata = { title: "Document" };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireEB();
  const id = z.coerce.number().int().positive().safeParse((await params).id);
  if (!id.success) notFound();
  let initial;
  try {
    initial = getDocument(getDb(), id.data);
  } catch (error) {
    if (error instanceof DocumentError) notFound();
    throw error;
  }
  return <Workspace key={id.data} initial={initial} />;
}
