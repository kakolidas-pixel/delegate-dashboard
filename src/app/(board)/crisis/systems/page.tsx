import { Directorate } from "@/components/crisis/directorate/Directorate";
import { Heading } from "@/components/ui";
import { getDb } from "@/server/db/client";
import { editorPage } from "@/server/crisis/editor";
import { requireEB } from "@/server/web";

export const metadata = { title: "Space and Cyber" };

export default async function SystemsPage() {
  await requireEB();
  return (
    <>
      <Heading title="Space and Cyber" standfirst="A fictional satellite registry and digital systems. Nothing here tracks or connects to anything real." />
      <Directorate initial={editorPage(getDb())} kinds={["space_asset", "cyber_system"]} />
    </>
  );
}
