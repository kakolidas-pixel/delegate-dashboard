import { AiSettings } from "@/components/ai/AiSettings";
import { Accounts } from "@/components/board/Accounts";
import { Configuration } from "@/components/proceedings/Configuration";
import { DataTable, Heading } from "@/components/ui";
import { getSettingsOverview } from "@/server/queries";
import { requireEB } from "@/server/web";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireEB();
  const { displays } = getSettingsOverview();
  return (
    <>
      <Heading title="Settings" standfirst="Sessions, agendas and speaking times. Changing displays is a placeholder." />
      <Configuration />
      <AiSettings />
      <Accounts />
      <div className="mt-6">
        <Heading level={2} title="Paired displays" />
        <DataTable
          caption="Display keys"
          rows={displays}
          empty={null}
          columns={[
            { header: "Display", cell: (d) => d.name },
            { header: "Key", cell: (d) => (d.revokedAt ? "Revoked" : "Active") },
          ]}
        />
      </div>
    </>
  );
}
