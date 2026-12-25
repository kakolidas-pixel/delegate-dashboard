import { DataTable, EmptyState, Heading } from "@/components/ui";
import { CATEGORIES, METHODS } from "@/lib/voting/rules";
import { getDb } from "@/server/db/client";
import { listAuditEvents } from "@/server/queries";
import { voteBoard } from "@/server/voting/service";
import { requireEB } from "@/server/web";

export const metadata = { title: "Record of Proceedings" };

const time = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium" });

export default async function RecordsPage() {
  await requireEB();
  return (
    <>
      <Heading
        title="Record of Proceedings"
        standfirst="The latest 100 audit entries. The formal record, export and corrections are placeholders."
      />
      <h2 className="editorial-heading">Votes taken</h2>
      <DataTable
        caption="Votes taken"
        rows={voteBoard(getDb()).record}
        empty={<EmptyState title="No votes">No vote has been settled yet.</EmptyState>}
        columns={[
          { header: "Time", cell: (v) => time.format(v.at) },
          { header: "Kind", cell: (v) => CATEGORIES[v.category] },
          { header: "Question", cell: (v) => v.question },
          { header: "Taken", cell: (v) => (v.method === "consensus" ? "Consensus" : METHODS[v.method]) },
          { header: "Required", cell: (v) => `${v.majority}, ${v.needed} of ${v.eligible}` },
          {
            header: "Count",
            cell: (v) => (
              <>
                {v.tally ? `${v.tally.for} for, ${v.tally.against} against, ${v.tally.abstain} abstaining, ${v.tally.missing} missing, ${v.tally.invalid} invalid` : "No count"}
                {v.ballots.length > 0 && (
                  <details>
                    <summary>Ballots</summary>
                    {v.ballots.map((b) => `${b.name}: ${b.choice}`).join("; ")}
                  </details>
                )}
              </>
            ),
          },
          { header: "Outcome", cell: (v) => (v.status === "cancelled" ? "Cancelled" : v.method === "consensus" ? "Adopted by consensus" : v.passed ? "Carried" : "Not carried") },
          { header: "Confirmed by", cell: (v) => v.confirmedBy ?? "" },
        ]}
      />
      <h2 className="editorial-heading mt-6">History</h2>
      <DataTable
        caption="Audit history"
        rows={listAuditEvents()}
        empty={<EmptyState title="No entries">Nothing has been recorded yet.</EmptyState>}
        columns={[
          { header: "Time", cell: (e) => time.format(e.at) },
          { header: "Actor", cell: (e) => e.actorLabel },
          { header: "Action", cell: (e) => e.action },
          { header: "Subject", cell: (e) => e.subject ?? "" },
        ]}
      />
    </>
  );
}
