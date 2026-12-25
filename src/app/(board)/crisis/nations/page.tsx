import { NationalRegistry } from "@/components/crisis/registry/NationalRegistry";
import { Heading } from "@/components/ui";
import { editorPage } from "@/server/crisis/editor";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "National Registry" };

export default async function NationsPage() {
  await requireEB();
  return (
    <>
      <Heading title="National Registry" standfirst="National profiles, formations, equipment and installations. All operational matter is fictional." />
      <NationalRegistry initial={editorPage(getDb())} />
    </>
  );
}
