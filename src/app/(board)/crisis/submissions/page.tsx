import { BoardDesk } from "@/components/crisis/documents/BoardDesk";
import { boardDesk } from "@/server/crisis/diplomacy";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "Submissions" };

export default async function SubmissionsPage() {
  await requireEB();
  return <BoardDesk initial={boardDesk(getDb())} mode="submissions" />;
}
