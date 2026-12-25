import { Workspace } from "@/components/crisis/adjudication/Workspace";
import { adjudicationDesk } from "@/server/crisis/adjudication";
import { crisisSuggestions } from "@/server/crisis/assist";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "Collation and Adjudication" };

export default async function AdjudicationPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const member = await requireEB();
  const db = getDb();
  const { open } = await searchParams;
  return <Workspace key={open ?? ""} opened={open ?? null} initial={{ ...adjudicationDesk(db, member), ai: crisisSuggestions(db, null) }} />;
}
