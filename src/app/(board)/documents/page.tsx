import { Registry } from "@/components/documents/Registry";
import { getDb } from "@/server/db/client";
import { listDocuments } from "@/server/documents/service";
import { requireEB } from "@/server/web";

export const metadata = { title: "Document Registry" };

export default async function DocumentsPage() {
  await requireEB();
  return <Registry initial={listDocuments(getDb())} />;
}
