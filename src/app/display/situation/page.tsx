import { redirect } from "next/navigation";
import { SituationRoom } from "@/components/crisis/SituationRoom";
import { FullScreenControl } from "@/components/FullScreenControl";
import { situationFeed } from "@/server/crisis/broadcast";
import { liveInstance } from "@/server/crisis/instance";
import { getDb } from "@/server/db/client";
import { currentPrincipal } from "@/server/web";

export const metadata = { title: "Situation Room" };

const QUALITIES = ["low", "standard", "cinematic"] as const;

export default async function SituationPage({ searchParams }: { searchParams: Promise<{ quality?: string }> }) {
  // Pairing is done on the Chamber Display page.
  if (!((await currentPrincipal("display")) ?? (await currentPrincipal("eb")))) redirect("/display");
  // There is no Situation Room until the Board has switched to a crisis. A rehearsal is not one.
  if (!liveInstance(getDb())) redirect("/display");
  // A weak screen can be told to draw less: /display/situation?quality=low
  const { quality } = await searchParams;
  return (
    <main>
      <SituationRoom initial={situationFeed(getDb())} quality={QUALITIES.find((q) => q === quality)} />
      <FullScreenControl />
    </main>
  );
}
