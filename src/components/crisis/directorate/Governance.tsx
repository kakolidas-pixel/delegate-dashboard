"use client";

/**
 * Economy and Governance: one indicator adjusted for many countries at once, and
 * one country read at a time. Records are edited by the directorate around it,
 * and everything goes through a draft before anyone else sees it.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { adjust, ADJUSTMENTS, formatIndicator, INDICATORS, isNationKind, type Adjustment } from "@/lib/crisis/indicators";
import type { EditorPage, History } from "@/server/crisis/editor";
import { Button, DataTable, Field } from "../../ui";
import { IndicatorHistory, NationSections } from "../NationView";
import { Directorate, type PanelContext } from "./Directorate";

function Bulk({ page, editing, busy, send }: PanelContext) {
  const [key, setKey] = useState(INDICATORS[0]!.key);
  const [op, setOp] = useState<Adjustment>("set");
  const [amount, setAmount] = useState("");
  const [advisory, setAdvisory] = useState("");
  const [chosen, setChosen] = useState<number[]>([]);
  const indicator = INDICATORS.find((i) => i.key === key)!;
  const number = amount.trim() === "" ? NaN : Number(amount);
  const picked = page.delegations.filter((d) => chosen.includes(d.id));
  const rows = page.delegations.map((d) => {
    const current = page.objects.find((o) => o.kind === indicator.record && o.delegationId === d.id)?.data[indicator.key];
    const result = chosen.includes(d.id) && Number.isFinite(number) ? adjust(indicator, current, op, number) : null;
    return { id: d.id, name: d.name, current, result };
  });
  const blocked = rows.some((r) => r.result && "problem" in r.result);

  return (
    <form
      className="panel"
      aria-label="Bulk adjustment"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ type: "indicators.adjust", indicator: key, op, amount: number, delegationIds: picked.map((d) => d.id), advisory }).then((ok) => ok && setAmount(""));
      }}
    >
      <h2 className="editorial-heading">Adjust one indicator</h2>
      <div className="row">
        <div className="field">
          <label htmlFor="g-indicator">Indicator</label>
          <select id="g-indicator" value={key} onChange={(e) => setKey(e.target.value)}>
            {INDICATORS.map((i) => (
              <option key={i.key} value={i.key}>
                {i.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="g-op">Change</label>
          <select id="g-op" value={op} onChange={(e) => setOp(e.target.value as Adjustment)}>
            {Object.entries(ADJUSTMENTS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <Field id="g-amount" label={op === "scale" ? "Percent (may be negative)" : indicator.unit === "usd" ? "US dollars" : "Amount"} type="number" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="g-advisory">Advisory (shown with the figure; left empty, the present one stays)</label>
        <textarea id="g-advisory" rows={2} value={advisory} onChange={(e) => setAdvisory(e.target.value)} />
      </div>
      <div className="row">
        <Button variant="quiet" onClick={() => setChosen(page.delegations.map((d) => d.id))}>
          Select all
        </Button>
        <Button variant="quiet" onClick={() => setChosen([])}>
          Select none
        </Button>
      </div>
      <DataTable
        caption={`${indicator.label}, as drafted, by delegation`}
        columns={[
          {
            header: "Delegation",
            cell: (r) => (
              <label className="check">
                <input type="checkbox" checked={chosen.includes(r.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, r.id] : chosen.filter((id) => id !== r.id))} /> {r.name}
              </label>
            ),
          },
          { header: "Now", cell: (r) => formatIndicator(r.current, indicator.unit) },
          { header: "Would become", cell: (r) => (!r.result ? "" : "problem" in r.result ? r.result.problem : formatIndicator(r.result.value, indicator.unit)) },
        ]}
        rows={rows}
        empty={<p className="muted m-0">No delegation is on the roster.</p>}
      />
      <Button type="submit" disabled={!editing || busy || !picked.length || !Number.isFinite(number) || blocked}>
        Add to draft ({picked.length})
      </Button>
      {!editing && <p className="muted m-0">Start or choose a draft first.</p>}
    </form>
  );
}

function Inspect({ page }: { page: EditorPage }) {
  const [country, setCountry] = useState<number | null>(page.delegations[0]?.id ?? null);
  const [past, setPast] = useState<Record<string, History>>({});
  const own = page.objects.filter((o) => o.delegationId === country);
  const records = own.filter((o) => isNationKind(o.kind));
  const ids = records.map((o) => `${o.id}:${o.revision}`).join(",");

  useEffect(() => {
    if (!ids) return;
    let stopped = false;
    void Promise.all(
      ids.split(",").map(async (pair) => {
        const id = pair.split(":")[0]!;
        const response = await fetch(`/api/eb/crisis/world?history=${id}`, { cache: "no-store" }).catch(() => null);
        return [id, response?.ok ? ((await response.json()) as History) : []] as const;
      }),
    ).then((found) => !stopped && setPast(Object.fromEntries(found)));
    return () => {
      stopped = true;
    };
  }, [ids]);

  const leaders = ((own.find((o) => o.kind === "national_profile")?.data.institutions as { name: string; holder: string; status?: string; successor?: string; leader?: string }[] | undefined) ?? []).filter((i) => i.leader);
  // Developments belong here if they name the country; its places are needed to name them.
  const shown = page.objects.filter((o) => (o.delegationId === country && (isNationKind(o.kind) || o.kind === "development")) || o.kind === "geo_feature");

  return (
    <section className="panel" aria-label="National inspection">
      <h2 className="editorial-heading">Inspect one country</h2>
      <div className="field">
        <label htmlFor="g-country">Country</label>
        <select id="g-country" value={country ?? ""} onChange={(e) => setCountry(Number(e.target.value))}>
          {page.delegations.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>
      <p className="m-0">
        National leadership:{" "}
        {leaders.length
          ? leaders.map((l) => `${l.name}: ${l.holder || "not named"}${l.status ? ` (${l.status})` : ""}${l.successor ? `, successor ${l.successor}` : ""}`).join("; ")
          : "none recorded."}{" "}
        <Link href="/crisis/nations">Leadership and institutions are kept in the National Registry.</Link>
      </p>
      <NationSections items={shown.map((o) => ({ id: o.id, kind: o.kind, level: "full", title: String(o.data.title ?? o.data.name), data: o.data }))} />
      {records.map((o) =>
        isNationKind(o.kind) ? <IndicatorHistory key={o.id} kind={o.kind} states={(past[o.id] ?? []).filter((r) => !r.retired)} caption={`${String(o.data.name)}: published ${o.kind} figures`} /> : null,
      )}
    </section>
  );
}

export function Governance({ initial }: { initial: EditorPage }) {
  return (
    <Directorate
      initial={initial}
      kinds={["economy", "domestic", "development"]}
      panel={(context) => (
        <>
          <Bulk {...context} />
          <Inspect page={context.page} />
        </>
      )}
    />
  );
}
