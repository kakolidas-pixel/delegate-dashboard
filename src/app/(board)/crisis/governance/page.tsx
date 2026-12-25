import { Governance } from "@/components/crisis/directorate/Governance";
import { Heading } from "@/components/ui";
import { getDb } from "@/server/db/client";
import { editorPage } from "@/server/crisis/editor";
import { requireEB } from "@/server/web";

export const metadata = { title: "Economy and Governance" };

export default async function GovernancePage() {
  await requireEB();
  return (
    <>
      <Heading title="Economy and Governance" standfirst="Fictional national figures and conditions. They change only when the Board changes them." />
      <Governance initial={editorPage(getDb())} />
    </>
  );
}
