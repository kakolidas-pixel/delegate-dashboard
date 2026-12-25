"use client";

/**
 * One country's records, laid out to be read. The Board and the delegation use the
 * same view; only the Board is handed `actions`.
 */
import type { ReactNode } from "react";
import { allocationsOf, FORMATION_TYPES, hierarchy, READINESS, referenceCode, typeOf, unassigned, type Echelon, type Readiness } from "@/lib/crisis/registry";
import { DataTable } from "../ui";

export type Entry = { id: string; kind: string; data?: Record<string, unknown> };
type Profile = {
  name?: string;
  officialName?: string;
  capital?: string;
  government?: string;
  briefing?: string;
  institutions?: { name: string; role: string; holder: string; status?: string; successor?: string; leader?: string }[];
  echelons?: Echelon[];
  capabilities?: { name: string; value: string; note: string }[];
  records?: { title: string; date: string; body: string }[];
};

export const isInstallation = (r: Entry) => r.kind === "geo_feature" && r.data?.form === "installation";
const text = (value: unknown) => (typeof value === "string" ? value : "");
export const nameOf = (r: Entry) => text(r.data?.name);

function position(data: Record<string, unknown> | undefined) {
  const geometry = data?.geometry as { type: string; coordinates: [number, number] } | undefined;
  return geometry?.type === "Point" ? `${geometry.coordinates[1].toFixed(2)}, ${geometry.coordinates[0].toFixed(2)}` : geometry ? "Area on the map" : "";
}

export function RegisterView({ records, actions }: { records: Entry[]; actions?: (record: Entry) => ReactNode }) {
  const profile = records.find((r) => r.kind === "national_profile");
  const p = (profile?.data ?? {}) as Profile;
  const formations = records.filter((r) => r.kind === "formation");
  const equipment = records.filter((r) => r.kind === "equipment");
  const installations = records.filter(isInstallation);
  const titles = new Map(records.map((r) => [r.id, nameOf(r)]));
  const reference = (r: Entry) => <span className="muted">{referenceCode(r.kind, r.id)}</span>;

  return (
    <>
      <section className="panel" aria-label="National profile">
        <h2 className="editorial-heading">National profile</h2>
        {!profile ? (
          <p className="muted m-0">No profile is recorded.</p>
        ) : (
          <>
            <p className="m-0">
              <b>{p.officialName || p.name}</b>
              {p.capital && `. Capital: ${p.capital}`} {reference(profile)}
            </p>
            {p.government && <p className="m-0 world-body">{p.government}</p>}
            {p.briefing && <p className="m-0 world-body">{p.briefing}</p>}
            {!!p.institutions?.length && (
              <DataTable
                caption="Institutions"
                columns={[
                  { header: "Institution", cell: (r) => r.name },
                  { header: "Role", cell: (r) => r.role },
                  { header: "Held by", cell: (r) => r.holder },
                  { header: "Status", cell: (r) => r.status ?? "" },
                  { header: "Successor", cell: (r) => r.successor ?? "" },
                  { header: "Leadership", cell: (r) => (r.leader ? "Yes" : "") },
                ]}
                rows={p.institutions.map((r, id) => ({ ...r, id }))}
                empty={null}
              />
            )}
            {!!p.capabilities?.length && (
              <DataTable
                caption="Capability parameters (fictional)"
                columns={[
                  { header: "Capability (fictional)", cell: (r) => r.name },
                  { header: "Value", cell: (r) => r.value },
                  { header: "Note", cell: (r) => r.note },
                ]}
                rows={p.capabilities.map((r, id) => ({ ...r, id }))}
                empty={null}
              />
            )}
            {!!p.records?.length && (
              <ul className="records" aria-label="National records">
                {p.records.map((r, i) => (
                  <li key={i}>
                    <span>
                      <b>{r.title}</b> <span className="muted">{r.date}</span>
                    </span>
                    {r.body && <span className="world-body">{r.body}</span>}
                  </li>
                ))}
              </ul>
            )}
            {actions?.(profile)}
          </>
        )}
      </section>

      <section className="panel" aria-label="Formations">
        <h2 className="editorial-heading">Formations</h2>
        {!formations.length && <p className="muted m-0">No formation is recorded.</p>}
        <ul className="records">
          {hierarchy(formations).map(({ record, depth }) => {
            const d = record.data ?? {};
            const type = FORMATION_TYPES[typeOf(d, p.echelons)].label;
            const sites = [d.locationId, ...((d.installationIds as string[] | undefined) ?? [])].flatMap((id) => titles.get(id as string) ?? []);
            const held = equipment.flatMap((e) => allocationsOf(e.data ?? {}).flatMap((a) => (a.formationId === record.id ? [`${a.quantity} × ${nameOf(e)}`] : [])));
            return (
              <li key={record.id} style={{ paddingLeft: `calc(${Math.min(depth, 8)} * var(--space-5))` }}>
                <span>
                  <span className="sr-only">Level {depth + 1}. </span>
                  <b>{nameOf(record)}</b> {reference(record)}
                </span>
                <span className="muted">
                  {[text(d.echelon), type !== text(d.echelon) && type !== "Other" && type, text(d.condition), READINESS[(d.readiness as Readiness) ?? "ready"], d.available === false && "not available"].filter(Boolean).join(", ")}
                </span>
                {!!sites.length && <span>At: {[...new Set(sites)].join(", ")}</span>}
                {!!held.length && <span>Holds: {held.join(", ")}</span>}
                {d.heritage ? <span>Historical identity: {text(d.heritage)}</span> : null}
                {d.note ? <span className="world-body">{text(d.note)}</span> : null}
                {actions?.(record)}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="panel" aria-label="Equipment">
        <h2 className="editorial-heading">Equipment (fictional)</h2>
        <DataTable
          caption="Equipment inventory"
          columns={[
            { header: "Item", cell: (r) => (<><b>{nameOf(r)}</b> {reference(r)}</>) },
            {
              header: "Category",
              cell: (r) => {
                const unmanned = r.data?.unmanned as { domain: string; role: string } | undefined;
                return unmanned ? `${text(r.data?.category)} (unmanned ${unmanned.domain}, ${unmanned.role})` : text(r.data?.category);
              },
            },
            { header: "Held", cell: (r) => Number(r.data?.quantity) },
            { header: "Unavailable", cell: (r) => Number(r.data?.unavailable ?? 0) },
            { header: "Unassigned", cell: (r) => unassigned(r.data ?? {}) },
            {
              header: "Assigned to",
              cell: (r) =>
                allocationsOf(r.data ?? {})
                  .map((a) => `${titles.get(a.formationId) ?? "a formation"}: ${a.quantity}`)
                  .join("; "),
            },
            { header: "State", cell: (r) => `${text(r.data?.condition) || "operational"}, ${READINESS[(r.data?.readiness as Readiness) ?? "ready"].toLowerCase()}` },
            ...(actions ? [{ header: "Actions", cell: actions }] : []),
          ]}
          rows={equipment}
          empty={<p className="muted m-0">No equipment is recorded.</p>}
        />
      </section>

      <section className="panel" aria-label="Installations">
        <h2 className="editorial-heading">Installations (fictional)</h2>
        {!installations.length && <p className="muted m-0">No installation is recorded.</p>}
        <ul className="records">
          {installations.map((r) => (
            <li key={r.id}>
              <span>
                <b>{nameOf(r)}</b> {reference(r)}
              </span>
              <span className="muted">{[text(r.data?.category), text(r.data?.condition), position(r.data)].filter(Boolean).join(", ")}</span>
              {r.data?.note ? <span className="world-body">{text(r.data.note)}</span> : null}
              {actions?.(r)}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
