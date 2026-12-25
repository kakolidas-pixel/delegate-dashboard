import { CrisisAdmin } from "@/components/crisis/CrisisAdmin";
import { Heading } from "@/components/ui";
import { boardView } from "@/server/crisis/view";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export const metadata = { title: "Crisis Administration" };

export default async function AdministrationPage() {
  await requireEB();
  return (
    <>
      <Heading title="Crisis Administration" standfirst="Activation, lifecycle, clocks and submission channels. Committee proceedings are not affected by anything here." />
      <CrisisAdmin initial={boardView(getDb())} />
    </>
  );
}
