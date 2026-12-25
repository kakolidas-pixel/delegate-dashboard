import { Scheduler } from "@/components/crisis/publication/Scheduler";
import { publicationDesk } from "@/server/crisis/publication";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "Event Scheduler" };

export default async function EventSchedulerPage() {
  await requireEB();
  return <Scheduler initial={publicationDesk(getDb())} />;
}
