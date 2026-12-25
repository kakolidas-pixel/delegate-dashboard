import { Directorate } from "@/components/crisis/directorate/Directorate";
import { Heading } from "@/components/ui";
import { getDb } from "@/server/db/client";
import { editorPage } from "@/server/crisis/editor";
import { requireEB } from "@/server/web";

export const metadata = { title: "Intelligence Directorate" };

export default async function IntelligencePage() {
  await requireEB();
  return (
    <>
      <Heading title="Intelligence Directorate" standfirst="Reports and capabilities, all fictional. Unmanned inventories are kept in the National Registry." />
      <Directorate initial={editorPage(getDb())} kinds={["intelligence", "intel_capability"]} />
    </>
  );
}
