"use client";

/** The scenario library and the tools for one scenario. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CrisisCommand } from "@/server/crisis/instance";
import type { ScenarioCommand, ScenarioConfig } from "@/lib/crisis/scenario";
import { INTERNET } from "@/lib/crisis/types";
import type { ScenarioDesk, SelectedScenario } from "@/server/crisis/scenario-desk";
import { Gavel } from "../../Gavel";
import { Button, Field, Notice } from "../../ui";
import { NarrativePlan, Timeline } from "./Planning";
import { Records } from "./Records";
import { Check, Rehearse } from "./Rehearse";

/** Each returns whether it was done; a refusal is shown at the top. */
export type Send = (command: ScenarioCommand | object) => Promise<boolean>;
export type Control = (command: CrisisCommand | object) => Promise<boolean>;
/** Returns the new file's identifier, or null. */
export type Upload = (file: File) => Promise<string | null>;

const API = "/api/eb/crisis/scenarios";
const TABS = ["General", "Records", "Files", "Narrative", "Timeline", "Check and preview", "Rehearse and activate"] as const;

export function ScenarioBuilder({ initial }: { initial: ScenarioDesk }) {
  const [desk, setDesk] = useState(initial);
  const [id, setId] = useState("");
  const [as, setAs] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number]>("General");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [pack, setPack] = useState<unknown>(null);
  const [map, setMap] = useState("");
  // A preview is another trial activation, so it is asked for only where it is shown.
  const query = `?${new URLSearchParams({ id, as: tab === "Check and preview" ? as : "" })}`;
  const scenario = desk.selected?.id === id ? desk.selected : null;
  // A late answer to an earlier choice is dropped.
  const asked = useRef(query);

  const refresh = useCallback(async () => {
    asked.current = query;
    const response = await fetch(`${API}${query}`, { cache: "no-store" }).catch(() => null);
    if (response?.status === 401) return location.reload();
    if (response?.ok && asked.current === query) setDesk((await response.json()) as ScenarioDesk);
  }, [query]);
  useEffect(() => {
    const first = window.setTimeout(refresh, 0);
    const every = tab === "Rehearse and activate" ? window.setInterval(refresh, 5000) : 0;
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [refresh, tab]);

  async function post(url: string, init: RequestInit) {
    setBusy(true);
    const response = await fetch(url, { method: "POST", ...init }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as Record<string, unknown> | null;
    setError(response?.ok ? null : ((body?.error as string | undefined) ?? "The server did not answer. Nothing may have changed."));
    setBusy(false);
    return response?.ok ? body : null;
  }
  const json = (body: object): RequestInit => ({ headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const send: Send = async (command) => {
    const body = (await post(`${API}${query}`, json(command))) as (ScenarioDesk & { created?: string }) | null;
    if (!body) {
      await refresh();
      return false;
    }
    setDesk(body);
    if (body.created) setId(body.created);
    return true;
  };
  const control: Control = async (command) => {
    const body = await post("/api/eb/crisis", json(command));
    await refresh();
    return Boolean(body);
  };
  const upload: Upload = async (file) => {
    if (!scenario) return null;
    const form = new FormData();
    form.set("scenarioId", scenario.id);
    form.set("expectedRevision", String(scenario.revision));
    form.set("file", file);
    const body = await post(`${API}/assets`, { body: form });
    await refresh();
    return (body?.id as string | undefined) ?? null;
  };

  function importPackage() {
    let delegationMap: Record<string, string>;
    try {
      delegationMap = Object.fromEntries(
        map
          .split(",")
          .map((pair) => pair.split("=").map((x) => x.trim()))
          .filter(([a]) => a)
          .map(([a, b]) => [a!, b ?? ""]),
      );
    } catch {
      return setError("Write code substitutions as OLD=NEW, separated by commas.");
    }
    void send({ type: "package.import", package: pack, delegationMap });
  }

  return (
    <div className="chamber-console">
      {error && <Notice action={<Button onClick={() => setError(null)}>Dismiss</Button>}>{error}</Notice>}

      <section className="panel" aria-label="Scenario library">
        <div className="row">
          <div className="field">
            <label htmlFor="sc-pick">Scenario</label>
            <select id="sc-pick" value={id} onChange={(e) => (setId(e.target.value), setAs(""))}>
              <option value="">{desk.scenarios.length ? "Choose a scenario" : "No scenario yet"}</option>
              {desk.scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.items} records)
                </option>
              ))}
            </select>
          </div>
          <Field id="sc-title" label="Title for a new one or a copy" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Button disabled={busy || !title.trim()} onClick={async () => (await send({ type: "scenario.create", title })) && setTitle("")}>
            Create
          </Button>
          <Button variant="quiet" disabled={busy || !title.trim() || !scenario} onClick={async () => (await send({ type: "scenario.duplicate", scenarioId: scenario!.id, title })) && setTitle("")}>
            Duplicate
          </Button>
          {scenario && (
            <a className="btn quiet" href={`${API}/export?id=${scenario.id}`} download>
              Export
            </a>
          )}
        </div>
        <details>
          <summary>Import a scenario package</summary>
          <p className="muted m-0">Always makes a new scenario. A package holds no passwords, access codes or anything from a running crisis.</p>
          <div className="row">
            <div className="field">
              <label htmlFor="sc-file">Package file</label>
              <input
                id="sc-file"
                type="file"
                accept="application/json,.json"
                onChange={async (e) => {
                  const text = await e.target.files?.[0]?.text();
                  try {
                    setPack(text ? JSON.parse(text) : null);
                  } catch {
                    setPack(null);
                    setError("That file is not valid JSON.");
                  }
                }}
              />
            </div>
            <Field id="sc-map" label="Delegation code substitutions" help="Only if this roster differs: OLD=NEW, OLD2=NEW2" value={map} onChange={(e) => setMap(e.target.value)} />
            <Button disabled={busy || !pack} onClick={importPackage}>
              Import
            </Button>
          </div>
        </details>
      </section>

      {scenario && (
        <>
          <nav aria-label="Scenario tools" className="row">
            {TABS.map((t) => (
              <Button key={t} variant={t === tab ? "plain" : "quiet"} aria-pressed={t === tab} onClick={() => setTab(t)}>
                {t}
                {t === "Check and preview" && scenario.validation.errors.length > 0 && ` (${scenario.validation.errors.length})`}
              </Button>
            ))}
          </nav>
          {tab === "General" && <General key={`${scenario.id}:${scenario.revision}`} scenario={scenario} busy={busy} send={send} />}
          {tab === "Records" && <Records key={scenario.id} scenario={scenario} delegations={desk.delegations} busy={busy} send={send} upload={upload} />}
          {tab === "Files" && (
            <section className="panel" aria-label="Media files">
              <p className="muted m-0">PDF, PNG or JPEG. Attach them to intelligence reports. File names are shown to whoever receives the report.</p>
              <div className="field">
                <label htmlFor="sc-asset">Add a file (10 MB at most)</label>
                <input
                  id="sc-asset"
                  type="file"
                  accept="application/pdf,image/png,image/jpeg"
                  disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void upload(file);
                    e.target.value = "";
                  }}
                />
              </div>
              <ul className="records">
                {scenario.assets.map((a) => (
                  <li key={a.id} className="row">
                    <a href={`${API}/assets?scenarioId=${scenario.id}&id=${a.id}`} download>
                      {a.name}
                    </a>
                    <span className="muted">{Math.ceil(a.size / 1024)} KB</span>
                    <Gavel label="Remove" disabled={busy} onConfirm={() => send({ type: "asset.remove", scenarioId: scenario.id, expectedRevision: scenario.revision, assetId: a.id })} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {tab === "Narrative" && <NarrativePlan key={scenario.id} scenario={scenario} busy={busy} send={send} />}
          {tab === "Timeline" && <Timeline scenario={scenario} />}
          {tab === "Check and preview" && <Check scenario={scenario} delegations={desk.delegations} as={as} onPerspective={setAs} />}
          {tab === "Rehearse and activate" && <Rehearse key={scenario.id} scenario={scenario} desk={desk} busy={busy} send={send} control={control} />}
        </>
      )}
    </div>
  );
}

function General({ scenario, busy, send }: { scenario: SelectedScenario; busy: boolean; send: Send }) {
  const [title, setTitle] = useState(scenario.title);
  const [description, setDescription] = useState(scenario.description);
  const [config, setConfig] = useState<ScenarioConfig>(scenario.config);
  return (
    <form
      className="panel"
      aria-label="General settings"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ type: "scenario.update", scenarioId: scenario.id, expectedRevision: scenario.revision, title, description, config });
      }}
    >
      <Field id="g-title" label="Title (delegates see it once activated)" required value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="field">
        <label htmlFor="g-description">Description (Board only)</label>
        <textarea id="g-description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <Field
        id="g-start"
        label="Simulation starts (UTC)"
        type="datetime-local"
        value={config.simulationStart === null ? "" : new Date(config.simulationStart).toISOString().slice(0, 16)}
        onChange={(e) => setConfig({ ...config, simulationStart: e.target.value ? Date.parse(`${e.target.value}Z`) : null })}
      />
      <Field id="g-rate" label="Simulation clock speed (×)" type="number" min="0.1" max="1000" step="0.1" value={config.clockRate} onChange={(e) => setConfig({ ...config, clockRate: Number(e.target.value) })} />
      <div className="field">
        <label htmlFor="g-internet">Internet use during the crisis (a notice only)</label>
        <select id="g-internet" value={config.internet} onChange={(e) => setConfig({ ...config, internet: e.target.value as ScenarioConfig["internet"] })}>
          {INTERNET.map((p) => (
            <option key={p} value={p}>
              {{ unstated: "Not stated", permitted: "Permitted", not_permitted: "Not permitted" }[p]}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={busy}>
        Save
      </Button>
    </form>
  );
}
