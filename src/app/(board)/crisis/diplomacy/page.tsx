import { BoardDesk } from "@/components/crisis/documents/BoardDesk";
import { boardDesk } from "@/server/crisis/diplomacy";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "Diplomatic Registry" };

export default async function DiplomacyPage() {
  await requireEB();
  return <BoardDesk initial={boardDesk(getDb())} mode="diplomacy" />;
}
