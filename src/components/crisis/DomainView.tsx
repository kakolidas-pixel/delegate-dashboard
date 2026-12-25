/**
 * Intelligence, unmanned, space, cyber and national records, laid out to be read. It shows
 * only what it is handed: the server has already decided what that is.
 */
import { useState } from "react";
import { ORBITS, STANDINGS, type Orbit } from "@/lib/crisis/types";
import type { Item } from "@/lib/crisis/views";
import { Button, DataTable, Paper } from "../ui";
import { NationSections } from "./NationView";
import { simulationLabel } from "./shared";

export const DOMAIN_KINDS: readonly Item["kind"][] = ["intelligence", "intel_capability", "space_asset", "cyber_system", "economy", "domestic", "development"];

export const spoken = (value: unknown) => (typeof value === "string" ? value.replaceAll("_", " ") : "");
const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);
export const standingOf = (item: Item) => (typeof item.data?.standing === "string" ? STANDINGS[item.data.standing as keyof typeof STANDINGS] : undefined);

/** What a report says about itself: its record in full, or the Board's wording in a redacted variant. */
export function reportFacts(item: Item): string[] {
  const d = (item.data ?? item.report ?? {}) as Record<string, unknown>;
  return [
    standingOf(item),
    typeof d.assessedBy === "string" && d.assessedBy ? `By: ${d.assessedBy}` : null,
    typeof d.source === "string" ? `Source: ${d.source}` : null,
    typeof d.reportedAt === "number" ? simulationLabel(d.reportedAt) : null,
    typeof d.confidence === "string" ? `Confidence: ${d.confidence}` : null,
    typeof d.verification === "string" ? d.verification : null,
    d.completeness && d.completeness !== "complete" ? `${spoken(d.completeness)} report` : null,
    d.outdated === true ? "Outdated" : null,
  ].filter((v): v is string => Boolean(v));
}

const Level = ({ item }: { item: Item }) => (item.level === "full" ? null : <span className="muted"> ({item.level})</span>);

export function DomainView({
  items,
  fileHref,
  only,
  onShow,
}: {
  items: Item[];
  fileHref?: (id: string) => string;
  /** One part of the register, for a screen that shows them apart. */
  only?: "intelligence" | "systems" | "nation";
  onShow?: (id: string) => void;
}) {
  const [standing, setStanding] = useState("");
  const titles = new Map(items.map((i) => [i.id, i.title]));
  const named = (ids: unknown) => list(ids).flatMap((id) => titles.get(id) ?? []).join(", ");
  const of = (kind: Item["kind"]) => items.filter((i) => i.kind === kind);
  const reports = of("intelligence").filter((r) => !standing || r.data?.standing === standing);
  const unmanned = items.filter((i) => i.kind === "equipment" && i.data?.unmanned);
  const name = (item: Item) => (
    <>
      <b>{item.title}</b>
      <Level item={item} />
      {item.own && <span className="muted"> (yours)</span>}
      {item.text && <span className="world-body block">{item.text}</span>}
      {onShow && (
        <Button variant="quiet" onClick={() => onShow(item.id)}>
          Details on map
        </Button>
      )}
    </>
  );

  return (
    <>
      {(!only || only === "intelligence") && (
      <>
      <section className="panel" aria-label="Intelligence reports">
        <h2 className="editorial-heading">Intelligence reports</h2>
        <p className="muted m-0">Fictional. Reports may be incomplete, wrong, out of date or contradict one another.</p>
        {of("intelligence").some((r) => r.data?.standing) && (
          <div className="field">
            <label htmlFor="domain-standing">Show</label>
            <select id="domain-standing" value={standing} onChange={(e) => setStanding(e.target.value)}>
              <option value="">All reports</option>
              {Object.entries(STANDINGS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        )}
        {!reports.length && <p className="muted m-0">No report to show.</p>}
        <ul className="records">
          {reports.map((r) => {
            const replacedBy = of("intelligence")
              .filter((o) => list(o.data?.supersedesIds).includes(r.id))
              .map((o) => o.title)
              .join(", ");
            return (
              <li key={r.id}>
                <Paper title={standingOf(r) ?? "Report"} aside={r.level === "full" ? undefined : r.level}>
                  <p className="m-0 font-semibold">{r.title}</p>
                  {onShow && (
                    <Button variant="quiet" onClick={() => onShow(r.id)}>
                      Open on map
                    </Button>
                  )}
                  <p className="world-facts">{reportFacts(r).join(" · ")}</p>
                  <p className="world-body">{r.text ?? String(r.data?.body ?? "")}</p>
                  {named(r.data?.aboutIds) && <p className="m-0">About: {named(r.data?.aboutIds)}</p>}
                  {named(r.data?.contradictsIds) && <p className="m-0">Contradicts: {named(r.data?.contradictsIds)}</p>}
                  {named(r.data?.supersedesIds) && <p className="m-0">Replaces: {named(r.data?.supersedesIds)}</p>}
                  {replacedBy && <p className="m-0">Replaced by: {replacedBy}</p>}
                  {fileHref && !!r.files?.length && (
                    <p className="m-0">
                      Attached:{" "}
                      {r.files.map((f) => (
                        <a key={f.id} href={fileHref(f.id)} download className="mr-3">
                          {f.name}
                        </a>
                      ))}
                    </p>
                  )}
                </Paper>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="panel" aria-label="Intelligence capabilities">
        <h2 className="editorial-heading">Intelligence capabilities (fictional)</h2>
        <DataTable
          caption="Intelligence capabilities"
          columns={[
            { header: "Capability", cell: name },
            { header: "Discipline", cell: (r) => spoken(r.data?.discipline) },
            { header: "Proficiency", cell: (r) => spoken(r.data?.proficiency) },
            { header: "State", cell: (r) => (r.data ? `${spoken(r.data.condition)}${r.data.available === false ? ", not available" : ""}` : "") },
          ]}
          rows={of("intel_capability")}
          empty={<p className="muted m-0">None to show.</p>}
        />
      </section>

      <section className="panel" aria-label="Unmanned systems">
        <h2 className="editorial-heading">Unmanned systems (fictional)</h2>
        <DataTable
          caption="Unmanned system inventory"
          columns={[
            { header: "System", cell: name },
            { header: "Domain", cell: (r) => spoken((r.data?.unmanned as { domain: string }).domain) },
            { header: "Role", cell: (r) => spoken((r.data?.unmanned as { role: string }).role) },
            { header: "Held", cell: (r) => Number(r.data?.quantity) },
            { header: "Unavailable", cell: (r) => Number(r.data?.unavailable ?? 0) },
            { header: "Condition", cell: (r) => spoken(r.data?.condition) },
          ]}
          rows={unmanned}
          empty={<p className="muted m-0">None to show.</p>}
        />
      </section>

      </>
      )}
      {(!only || only === "systems") && (
      <>
      <section className="panel" aria-label="Space assets">
        <h2 className="editorial-heading">Space assets (fictional)</h2>
        <DataTable
          caption="Satellite registry"
          columns={[
            { header: "Asset", cell: name },
            { header: "Orbit", cell: (r) => (r.data ? ORBITS[r.data.orbit as Orbit] : "") },
            { header: "Mission", cell: (r) => spoken(r.data?.mission) },
            { header: "Owner and operator", cell: (r) => [r.data?.ownerName, r.data?.operator].filter(Boolean).join(" / ") },
            { header: "In service", cell: (r) => (r.data ? `${Number(r.data.total) - Number(r.data.outOfService)} of ${Number(r.data.total)}, ${spoken(r.data.condition)}` : "") },
            { header: "Services", cell: (r) => ((r.data?.services as { name: string; availability: string }[] | undefined) ?? []).map((s) => `${s.name}: ${s.availability}`).join("; ") },
            { header: "Your access", cell: (r) => (typeof r.data?.access === "boolean" ? (r.data.access ? "Yes" : "No") : "") },
          ]}
          rows={of("space_asset")}
          empty={<p className="muted m-0">None to show.</p>}
        />
      </section>

      <section className="panel" aria-label="Cyber infrastructure">
        <h2 className="editorial-heading">Cyber infrastructure (fictional)</h2>
        <DataTable
          caption="Digital systems"
          columns={[
            { header: "System", cell: name },
            { header: "Sector", cell: (r) => spoken(r.data?.sector) },
            { header: "Status", cell: (r) => spoken(r.data?.status) },
            ...(["availability", "integrity", "resilience"] as const).map((key) => ({
              header: key[0]!.toUpperCase() + key.slice(1),
              cell: (r: Item) =>
                typeof r.data?.[key] === "number" ? (
                  <>
                    <meter min={0} max={100} low={40} high={75} optimum={100} value={r.data[key] as number} aria-label={`${r.title}: ${key}`} /> {r.data[key] as number}
                  </>
                ) : (
                  ""
                ),
            })),
            {
              header: "Disruption and recovery",
              cell: (r) => (
                <span className="world-body">
                  {[
                    r.data?.disruption,
                    r.data?.recovery,
                    typeof r.data?.expectedRecovery === "number" && `Recovery expected ${simulationLabel(r.data.expectedRecovery)}`,
                    named(r.data?.dependsOnIds) && `Depends on: ${named(r.data?.dependsOnIds)}`,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                </span>
              ),
            },
          ]}
          rows={of("cyber_system")}
          empty={<p className="muted m-0">None to show.</p>}
        />
      </section>
      </>
      )}
      {(!only || only === "nation") && <NationSections items={items} />}
    </>
  );
}
