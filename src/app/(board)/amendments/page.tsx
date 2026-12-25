import { Ledger } from "@/components/amendments/Ledger";
import { getDb } from "@/server/db/client";
import { boardLedger } from "@/server/legislation/board";
import { requireEB } from "@/server/web";

export const metadata = { title: "Amendment Ledger" };

export default async function AmendmentsPage() {
  await requireEB();
  return <Ledger initial={boardLedger(getDb())} />;
}
