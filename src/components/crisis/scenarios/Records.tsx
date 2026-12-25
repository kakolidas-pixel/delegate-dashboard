"use client";

/** The records of one scenario, by subject. Each has a form, and can also be written as data. */
import { useState } from "react";
import { SINGLE_KINDS, type Kind } from "@/lib/crisis/types";
import type { SelectedScenario } from "@/server/crisis/scenario-desk";
import { MapView } from "../../map/MapView";
import { Gavel } from "../../Gavel";
import { Button, Notice } from "../../ui";
import { DomainForm, titleOf, type DomainDraft } from "../directorate/DomainForm";
import { GROUPS, initialFor, labelOf, specFor, tidy } from "./fields";
import type { Send, Upload } from "./ScenarioBuilder";

type Delegation = { id: number; name: string };

export function Records({ scenario, delegations, busy, send, upload }: { scenario: SelectedScenario; delegations: Delegation[]; busy: boolean; send: Send; upload: Upload }) {
  const [group, setGroup] = useState(0);
  const [owner, setOwner] = useState("");
  const [form, setForm] = useState<DomainDraft | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [national, setNational] = useState("");
  const chosen = GROUPS[group]!;
  const names = new Map(delegations.map((d) => [d.id, d.name]));
  const items = scenario.items.filter((i) => chosen.kinds.includes(i.kind) && (!owner || String(i.delegationId) === owner));
  const flagged = new Set(scenario.validation.errors.map((e) => e.itemId));

  const close = () => {
    setForm(null);
    setRaw(null);
    setProblem(null);
  };
  const open = (kind: Kind, id?: string) => {
    const item = scenario.items.find((i) => i.id === id);
    close();
    setForm({
      entityId: item?.id ?? null,
      seen: null,
      kind: kind as DomainDraft["kind"],
      delegationId: item?.delegationId ?? (owner ? Number(owner) : null),
      data: { ...initialFor(kind), ...item?.data },
      rules: item?.disclosure ?? [],
    });
  };
  async function save(data: unknown, disclosure: unknown) {
    if (!form) return;
    const ok = await send({ type: "item.save", scenarioId: scenario.id, expectedRevision: scenario.revision, item: { id: form.entityId ?? undefined, kind: form.kind, delegationId: form.delegationId, data, disclosure } });
    if (ok) close();
  }
  function saveRaw() {
    let parsed: { data?: unknown; disclosure?: unknown };
    try {
      parsed = JSON.parse(raw!);
    } catch {
      return setProblem("That is not valid JSON.");
    }
    setProblem(null);
    void save(parsed.data, parsed.disclosure ?? []);
  }

  const shapes = scenario.items
    .filter((i) => i.kind === "geo_feature" || i.kind === "effect")
    .map((i) => ({ id: i.id, kind: i.kind, level: "full" as const, title: titleOf(i), data: i.data }));

  return (
    <>
      <section className="panel" aria-label="Subject">
        <div className="row">
          {GROUPS.map((g, i) => (
            <Button key={g.label} variant={i === group ? "plain" : "quiet"} aria-pressed={i === group} onClick={() => (setGroup(i), close())}>
              {g.label} ({scenario.items.filter((x) => g.kinds.includes(x.kind)).length})
            </Button>
          ))}
        </div>
        <p className="muted m-0">{chosen.help}</p>
        <div className="row">
          <div className="field">
            <label htmlFor="sc-owner">Show one country</label>
            <select id="sc-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">All</option>
              {delegations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          {chosen.kinds.map((kind) => (
            <Button key={kind} variant="quiet" disabled={busy} onClick={() => open(kind)}>
              Add {labelOf(kind)}
            </Button>
          ))}
        </div>
      </section>

      {group === 2 && (
        <section className="panel" aria-label="Initial map" style={{ height: 420 }}>
          <MapView surface="board" items={shapes} onPick={(pick) => ("ids" in pick && pick.ids[0] ? (open(scenario.items.find((i) => i.id === pick.ids[0])!.kind, pick.ids[0]), true) : false)} focus={null} />
        </section>
      )}

      {form && raw === null && (
        <>
          <DomainForm
            key={`${form.kind}:${form.entityId}`}
            form={form}
            spec={specFor(form.kind, scenario.items, form.delegationId)}
            saveLabel="Save to the scenario"
            objects={scenario.items}
            delegations={delegations}
            files={scenario.assets}
            busy={busy}
            onChange={setForm}
            onUpload={async (file) => {
              const added = await upload(file);
              if (added) setForm((f) => f && { ...f, data: { ...f.data, attachmentIds: [...((f.data.attachmentIds as string[] | undefined) ?? []), added] } });
            }}
            onSave={() => void save(tidy(form.data), form.rules)}
            onClose={close}
          />
          <div className="row">
            <Button variant="quiet" onClick={() => setRaw(JSON.stringify({ data: tidy(form.data), disclosure: form.rules }, null, 2))}>
              Edit as data
            </Button>
          </div>
        </>
      )}
      {form && raw !== null && (
        <section className="panel" aria-label="Record as data">
          <p className="muted m-0">Every field of the record, including those the form does not show. The server checks it.</p>
          {problem && <Notice>{problem}</Notice>}
          <div className="field">
            <label htmlFor="sc-raw">{labelOf(form.kind)}</label>
            <textarea id="sc-raw" rows={20} spellCheck={false} value={raw} onChange={(e) => setRaw(e.target.value)} />
          </div>
          <div className="row">
            <Button disabled={busy} onClick={saveRaw}>
              Save to the scenario
            </Button>
            <Button variant="quiet" onClick={close}>
              Cancel
            </Button>
          </div>
        </section>
      )}

      <section className="panel" aria-label="Records">
        {!items.length && <p className="muted m-0">Nothing here yet.</p>}
        <ul className="records">
          {items.map((i) => (
            <li key={i.id} className="row">
              <span>
                <b>{titleOf(i)}</b> <span className="muted">{labelOf(i.kind)}{i.delegationId !== null && `, ${names.get(i.delegationId) ?? "removed delegation"}`}{flagged.has(i.id) && ". Fails validation"}</span>
              </span>
              <span className="row">
                <Button variant="quiet" disabled={busy} onClick={() => open(i.kind, i.id)}>
                  Edit
                </Button>
                {!SINGLE_KINDS.includes(i.kind) && (
                <Button variant="quiet" disabled={busy} onClick={() => send({ type: "item.save", scenarioId: scenario.id, expectedRevision: scenario.revision, item: { kind: i.kind, delegationId: i.delegationId, data: { ...i.data, ...("title" in i.data ? { title: `${titleOf(i)} (copy)`.slice(0, 200) } : { name: `${titleOf(i)} (copy)`.slice(0, 200) }), ...(i.kind === "event" && { releaseIds: [] }) }, disclosure: i.disclosure } })}>
                  Duplicate
                </Button>
                )}
                <Gavel label="Remove" disabled={busy} onConfirm={() => send({ type: "item.remove", scenarioId: scenario.id, expectedRevision: scenario.revision, itemId: i.id })} />
              </span>
            </li>
          ))}
        </ul>
      </section>

      {group < 2 && (
        <details className="panel">
          <summary>Import a national package (profile, installations, formations, inventory)</summary>
          <p className="muted m-0">Choose one country above, then choose its package file. All of it is taken, or none.</p>
          <div className="field">
            <label htmlFor="sc-national">Package file (JSON)</label>
            <input id="sc-national" type="file" accept="application/json,.json" onChange={async (e) => setNational((await e.target.files?.[0]?.text()) ?? "")} />
          </div>
          <Button
            disabled={busy || !owner || !national}
            onClick={() => {
              let pack: unknown;
              try {
                pack = JSON.parse(national);
              } catch {
                return setProblem("That file is not valid JSON.");
              }
              setProblem(null);
              void send({ type: "national.import", scenarioId: scenario.id, expectedRevision: scenario.revision, delegationId: Number(owner), package: pack });
            }}
          >
            Import for {names.get(Number(owner)) ?? "a country"}
          </Button>
          {problem && !form && <Notice>{problem}</Notice>}
        </details>
      )}
    </>
  );
}
