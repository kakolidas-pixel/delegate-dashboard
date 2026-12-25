import { Placeholder } from "@/components/ui";
import { requireEB } from "@/server/web";

export const metadata = { title: "Correspondence" };

export default async function CorrespondencePage() {
  await requireEB();
  return <Placeholder title="Correspondence" willDo={["Confidential delegate chits", "Private replies from the Board"]} />;
}
