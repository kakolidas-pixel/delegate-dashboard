import { ScenarioBuilder } from "@/components/crisis/scenarios/ScenarioBuilder";
import { Heading } from "@/components/ui";
import { scenarioDesk } from "@/server/crisis/scenario-desk";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "Scenario Builder" };

export default async function ScenariosPage() {
  await requireEB();
  return (
    <>
      <Heading title="Scenario Builder" standfirst="Prepare, check and rehearse. Nothing here reaches a delegate or the screen, and editing a scenario never changes a crisis already activated from it." />
      <ScenarioBuilder initial={scenarioDesk(getDb())} />
    </>
  );
}
