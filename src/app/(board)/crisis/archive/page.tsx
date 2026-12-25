import { Archive } from "@/components/crisis/shell/Archive";
import { requireEB } from "@/server/web";

export const metadata = { title: "Historical Archive" };

export default async function ArchivePage() {
  await requireEB();
  return <Archive />;
}
