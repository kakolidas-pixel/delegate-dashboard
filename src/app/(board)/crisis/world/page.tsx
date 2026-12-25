import { WorldEditor } from "@/components/crisis/WorldEditor";
import { Heading } from "@/components/ui";
import { getDb } from "@/server/db/client";
import { editorPage } from "@/server/crisis/editor";
import { requireEB } from "@/server/web";

export const metadata = { title: "World Situation" };

export default async function WorldPage() {
  await requireEB();
  return (
    <>
      <Heading title="World Situation" standfirst="Real geography, with the scenario's fictional matter over it. Edit in a draft, preview it as any audience, then publish." />
      <WorldEditor initial={editorPage(getDb())} />
    </>
  );
}
