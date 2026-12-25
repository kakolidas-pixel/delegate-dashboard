import { Production } from "@/components/production/Production";
import { requireEB } from "@/server/web";

export const metadata = { title: "Production" };

export default async function ProductionPage() {
  await requireEB();
  return <Production />;
}
