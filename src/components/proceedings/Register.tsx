"use client";

import { useState } from "react";
import { parseRoster } from "@/lib/csv";
import { ATTENDANCE_LABELS } from "@/lib/procedure/types";
import { Gavel } from "../Gavel";
import { PortalPanel, usePortal } from "../portal/PortalPanel";
import { Button, DataTable, EmptyState, Heading } from "../ui";
import { useDelegations, useProceedings } from "./Provider";
import { QuorumLine, RollCall } from "./RollCall";

type Draft = { id: number | null; code: string; name: string; fullName: string; voting: boolean; position: number };
const BLANK: Draft = { id: null, code: "", name: "", fullName: "", voting: true, position: 0 };

function Editor({ draft, set, done }: { draft: Draft; set: (d: Draft) => void; done: () => void }) {
  const { send } = useProceedings();
  const text = (key: "code" | "name" | "fullName", label: string, max: number) => (
    <div className="field">
      <label htmlFor={`roster-${key}`}>{label}</label>
      <input id={`roster-${key}`} value={draft[key]} maxLength={max} required={key !== "fullName"} onChange={(e) => set({ ...draft, [key]: e.target.value })} />
    </div>
  );
  return (
    <form
      className="panel"
      aria-label={draft.id ? "Edit delegation" : "Add delegation"}
      onSubmit={(e) => {
        e.preventDefault();
        const { id, ...fields } = draft;
        void send(id ? { type: "roster.update", delegationId: id, ...fields } : { type: "roster.add", ...fields }).then((ok) => ok && done());
      }}
    >
      <h2 className="editorial-heading">{draft.id ? `Edit ${draft.name}` : "Add a delegation"}</h2>
      <div className="row">
        {text("code", "Code", 6)}
        {text("name", "Delegation name", 80)}
        {text("fullName", "Full official name", 160)}
        <div className="field count">
          <label htmlFor="roster-position">Roll order</label>
          <input id="roster-position" type="number" min={0} max={9999} value={draft.position} onChange={(e) => set({ ...draft, position: Number(e.target.value) })} />
        </div>
        <label className="check">
          <input type="checkbox" checked={draft.voting} onChange={(e) => set({ ...draft, voting: e.target.checked })} /> Voting delegation
        </label>
      </div>
      <p className="muted m-0 text-sm">The roll is called by roll order, then by name. Leave every order at 0 to call alphabetically.</p>
      <div className="row">
        <Button type="submit">{draft.id ? "Save the changes" : "Add the delegation"}</Button>
        <Button variant="quiet" onClick={done}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Import() {
  const { send } = useProceedings();
  const [csv, setCsv] = useState("");
  const parsed = csv.trim() ? parseRoster(csv) : null;
  return (
    <details className="disclosure">
      <summary>Import the roster from CSV</summary>
      <div className="panel">
        <p className="muted m-0 text-sm">
          First line: code,name,full_name,voting,position. Only code and name are required. Matching codes are updated; delegations not in the file are
          left as they are.
        </p>
        <div className="field">
          <label htmlFor="csv-file">CSV file</label>
          <input id="csv-file" type="file" accept=".csv,text/csv" onChange={(e) => void e.target.files?.[0]?.text().then(setCsv)} />
        </div>
        <div className="field">
          <label htmlFor="csv-text">Or paste the rows</label>
          <textarea id="csv-text" rows={6} value={csv} maxLength={40000} onChange={(e) => setCsv(e.target.value)} />
        </div>
        {parsed && (
          <div role="status">
            {parsed.errors.length ? (
              <ul className="m-0 pl-5 list-disc">
                {parsed.errors.slice(0, 8).map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            ) : (
              <p className="m-0">Delegations ready to import: {parsed.rows.length}.</p>
            )}
          </div>
        )}
        <Gavel label="Import the roster" again="Press again to import" disabled={!parsed || parsed.errors.length > 0} onConfirm={() => void send({ type: "roster.import", csv }).then((ok) => ok && setCsv(""))} />
      </div>
    </details>
  );
}

export function Register() {
  const { snapshot, send } = useProceedings();
  const portal = usePortal();
  const { onRoster } = useDelegations();
  const removed = snapshot.delegations.filter((d) => d.removed);
  const open = snapshot.session?.status === "open" || snapshot.session?.status === "suspended";
  const [calling, setCalling] = useState(snapshot.proceedings.stage === "roll_call");
  const [draft, setDraft] = useState<Draft | null>(null);

  return (
    <div className="chamber-console">
      <Heading title="Delegation Register" standfirst="Roster, attendance and portal access." />
      <QuorumLine />
      <PortalPanel portal={portal} />
      <div className="row">
        {open && (
          <Button variant="quiet" aria-pressed={calling} onClick={() => setCalling((was) => !was)}>
            {calling ? "Close the roll call" : "Take attendance here"}
          </Button>
        )}
        <Button variant="quiet" onClick={() => setDraft({ ...BLANK })}>
          Add a delegation
        </Button>
      </div>
      {open && calling && <RollCall />}
      {draft && <Editor key={draft.id ?? "new"} draft={draft} set={setDraft} done={() => setDraft(null)} />}
      <Import />
      <DataTable
        caption="Registered delegations"
        rows={onRoster}
        empty={<EmptyState title="No delegations">Add a delegation or import the roster.</EmptyState>}
        columns={[
          { header: "Code", cell: (d) => <b>{d.code}</b> },
          { header: "Delegation", cell: (d) => d.fullName },
          { header: "Attendance", cell: (d) => `${ATTENDANCE_LABELS[d.attendance]}${d.late ? " (late)" : ""}` },
          { header: "Votes", cell: (d) => (d.voting ? "Yes" : "Observer") },
          { header: "Order", cell: (d) => d.position },
          {
            header: "Portal access",
            cell: (d) => (
              <span className="row">
                <span>{d.access}</span>
                <Gavel
                  label={d.access === "Not issued" ? `Issue ${d.code}` : `Regenerate ${d.code}`}
                  again="Press again"
                  onConfirm={() => void portal.run({ type: "issue", delegationId: d.id })}
                />
                {d.access === "Issued" && <Gavel label={`Revoke ${d.code}`} again="Press again" onConfirm={() => void portal.run({ type: "revoke", delegationId: d.id })} />}
              </span>
            ),
          },
          {
            header: "Roster",
            cell: (d) => (
              <span className="row">
                <Button
                  variant="quiet"
                  aria-label={`Edit ${d.name}`}
                  onClick={() => setDraft({ id: d.id, code: d.code, name: d.name, fullName: d.fullName, voting: d.voting, position: d.position })}
                >
                  Edit
                </Button>
                <Gavel label="Remove" again="Press again" onConfirm={() => void send({ type: "roster.remove", delegationId: d.id })} />
              </span>
            ),
          },
        ]}
      />
      {removed.length > 0 && (
        <section aria-label="Removed delegations" className="panel">
          <h2 className="editorial-heading">Removed</h2>
          <ul className="records">
            {removed.map((d) => (
              <li key={d.id} className="row">
                <span>{d.fullName}</span>
                <Button variant="quiet" aria-label={`Restore ${d.name}`} onClick={() => void send({ type: "roster.restore", delegationId: d.id })}>
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
