import { PublicationDesk } from "@/components/crisis/publication/Desk";
import { publicationDesk } from "@/server/crisis/publication";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "Publication Desk" };

export default async function PublicationsPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  await requireEB();
  const { open } = await searchParams;
  // Keyed, so that a link to another package from the inspector opens it.
  return <PublicationDesk key={open ?? ""} initial={publicationDesk(getDb())} opened={open ?? null} />;
}
