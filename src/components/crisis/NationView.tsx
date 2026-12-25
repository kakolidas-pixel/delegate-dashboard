/**
 * National economy, domestic conditions and developments, laid out to be read.
 * Passive: nothing is entered here and nothing runs. It shows only what it is
 * handed, and every figure comes from the one record that holds it.
 */
import { CONTINUITY, debtRatio, DEVELOPMENT_STATUS, DEVELOPMENTS, formatIndicator, indicatorsOf, POLICY_STATUS, type NationKind } from "@/lib/crisis/indicators";
import type { Item } from "@/lib/crisis/views";
import { DataTable, Paper } from "../ui";
import { simulationLabel } from "./shared";

export type PastState = { at: number; worldRevision: number; data: Record<string, unknown> };
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const word = (labels: Record<string, string>, value: unknown) => labels[String(value)] ?? "";
type Row = Record<string, string>;
const rows = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]).map((r, id) => ({ id, row: r as Row })) : []);

/** Changes to one record, newest first. An advisory is repeated only where it changed. */
export function IndicatorHistory({ kind, states, caption }: { kind: NationKind; states: PastState[]; caption: string }) {
  if (!states.length) return null;
  const list = states.map((s, i) => ({ id: i, at: s.at, data: s.data, advisory: s.data.advisory !== states[i + 1]?.data.advisory ? String(s.data.advisory ?? "") : "" }));
  return (
    <details>
      <summary>Historical changes ({states.length})</summary>
      <DataTable
        caption={caption}
        columns={[
          { header: "Published", cell: (r) => when.format(r.at) },
          ...indicatorsOf(kind).map((i) => ({ header: i.label, cell: (r: (typeof list)[number]) => formatIndicator(r.data[i.key], i.unit) })),
          { header: "Advisory", cell: (r) => <span className="world-body">{r.advisory}</span> },
        ]}
        rows={list}
        empty={null}
      />
    </details>
  );
}

function NationRecord({ item, kind }: { item: Item; kind: NationKind }) {
  const data = item.data;
  const ratio = data ? debtRatio(data) : null;
  return (
    <Paper title={kind === "economy" ? "Economy" : "Domestic conditions"} aside={item.level === "full" ? undefined : item.level}>
      <p className="m-0 font-semibold">
        {item.title}
        {item.own && <span className="muted"> (yours)</span>}
      </p>
      {item.text && <p className="world-body">{item.text}</p>}
      {data && (
        <>
          <DataTable
            caption={`${item.title}: indicators (fictional)`}
            columns={[
              { header: "Indicator", cell: (r) => r.label },
              { header: "Value", cell: (r) => formatIndicator(data[r.key], r.unit) },
              { header: "Scale", cell: (r) => (r.unit === "index" && typeof data[r.key] === "number" ? <meter min={0} max={100} low={40} high={75} optimum={100} value={data[r.key] as number} aria-label={r.label} /> : "") },
            ]}
            rows={indicatorsOf(kind).map((i) => ({ ...i, id: i.key }))}
            empty={null}
          />
          {ratio !== null && <p className="m-0">Debt to GDP: {ratio}%</p>}
          {kind === "domestic" && (
            <>
              <p className="m-0">Government continuity: {word(CONTINUITY, data.continuity) || "Not stated"}</p>
              {!!data.continuityNote && <p className="world-body">{String(data.continuityNote)}</p>}
              {!!rows(data.services).length && (
                <DataTable
                  caption="Essential services"
                  columns={[
                    { header: "Service", cell: (r) => r.row.name },
                    { header: "Available", cell: (r) => `${r.row.availability}%` },
                    { header: "Note", cell: (r) => r.row.note },
                  ]}
                  rows={rows(data.services)}
                  empty={null}
                />
              )}
              {!!rows(data.policies).length && (
                <DataTable
                  caption="Emergency policy register"
                  columns={[
                    { header: "Policy", cell: (r) => r.row.name },
                    { header: "Status", cell: (r) => word(POLICY_STATUS, r.row.status) },
                    { header: "Since", cell: (r) => r.row.since },
                    { header: "Note", cell: (r) => r.row.note },
                  ]}
                  rows={rows(data.policies)}
                  empty={null}
                />
              )}
            </>
          )}
          {!!data.advisory && (
            <p className="world-body">
              <b>Advisory.</b> {String(data.advisory)}
            </p>
          )}
          {item.history && <IndicatorHistory kind={kind} states={item.history} caption={`${item.title}: past figures`} />}
        </>
      )}
    </Paper>
  );
}

export function NationSections({ items }: { items: Item[] }) {
  const places = new Map(items.map((i) => [i.id, i.title]));
  const developments = items.filter((i) => i.kind === "development").sort((a, b) => Number(b.data?.datedAt ?? 0) - Number(a.data?.datedAt ?? 0));
  const section = (kind: NationKind, label: string) => (
    <section className="panel" aria-label={label}>
      <h2 className="editorial-heading">{label}</h2>
      {!items.some((i) => i.kind === kind) && <p className="muted m-0">None to show.</p>}
      <ul className="records">
        {items
          .filter((i) => i.kind === kind)
          .sort((a, b) => Number(Boolean(b.own)) - Number(Boolean(a.own)) || a.title.localeCompare(b.title))
          .map((i) => (
            <li key={i.id}>
              <NationRecord item={i} kind={kind} />
            </li>
          ))}
      </ul>
    </section>
  );
  return (
    <>
      {section("economy", "National economy (fictional)")}
      {section("domestic", "Domestic governance (fictional)")}
      <section className="panel" aria-label="Developments">
        <h2 className="editorial-heading">Leadership, domestic and humanitarian developments</h2>
        {!developments.length && <p className="muted m-0">None to show.</p>}
        <ul className="records">
          {developments.map((d) => {
            const at = ((d.data?.locationIds as string[] | undefined) ?? []).flatMap((id) => places.get(id) ?? []);
            return (
              <li key={d.id}>
                <Paper title={word(DEVELOPMENTS, d.data?.category) || "Development"} aside={d.level === "full" ? word(DEVELOPMENT_STATUS, d.data?.status) : d.level}>
                  <p className="m-0 font-semibold">{d.title}</p>
                  {typeof d.data?.datedAt === "number" && <p className="world-facts">{simulationLabel(d.data.datedAt)}</p>}
                  <p className="world-body">{d.text ?? String(d.data?.body ?? "")}</p>
                  {!!at.length && <p className="m-0">At: {at.join(", ")}</p>}
                </Paper>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
