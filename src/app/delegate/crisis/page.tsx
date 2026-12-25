import { redirect } from "next/navigation";
import { WarCabinet } from "@/components/crisis/WarCabinet";
import { cabinetState, stateTag } from "@/server/crisis/notices";
import { getDb } from "@/server/db/client";
import { crisisDelegate } from "@/server/web";

export const metadata = { title: "National War Cabinet" };

export default async function CabinetPage() {
  const delegate = (await crisisDelegate()) ?? redirect("/delegate");
  const state = cabinetState(getDb(), delegate);
  // Open only while the Board has the crisis switched on for delegates; afterwards, only to say it is over.
  if (!state.view.available && state.view.status !== "concluded") redirect("/delegate");
  const cabinet = <WarCabinet initial={{ ...state, tag: stateTag(state) }} delegationName={delegate.name} />;
  if (delegate.kind !== "rehearsal") return cabinet;
  return (
    <>
      <p className="notice m-0" role="status">
        Rehearsal: test access as {delegate.name}. No delegation and no screen sees this. <a href="/crisis/scenarios">Back to the Scenario Builder</a>
      </p>
      {cabinet}
    </>
  );
}
