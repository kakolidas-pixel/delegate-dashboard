import { Overview } from "@/components/crisis/shell/Overview";
import { requireEB } from "@/server/web";

export const metadata = { title: "Crisis Directorate" };

export default async function OverviewPage() {
  await requireEB();
  return <Overview />;
}
