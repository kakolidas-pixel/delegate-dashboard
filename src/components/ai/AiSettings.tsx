"use client";

/** The local model: where it is, whether it answers, what it may be asked and what is waiting. */
import { useCallback, useEffect, useState } from "react";
import { AI_FEATURE_KEYS, AI_FEATURES, JOB_STATUS, type AiSettings as Settings } from "@/lib/ai";
import type { AiCommand, AiStatus } from "@/server/ai/service";
import { when } from "../delegate/shared";
import { Gavel } from "../Gavel";
import { Button, DataTable, Field, Heading } from "../ui";

type Reply = AiStatus & { message?: string; error?: string };
type Draft = Omit<Settings, "suspended">;
const draftOf = ({ endpoint, languageModel, embeddingModel, features, contextTokens, timeoutSeconds }: Settings): Draft => ({
  endpoint,
  languageModel,
  embeddingModel,
  features,
  contextTokens,
  timeoutSeconds,
});

const HEALTH = { unknown: "Not yet checked", reachable: "Reachable", unreachable: "Unreachable" } as const;
/** "nomic-embed-text" is listed by Ollama as "nomic-embed-text:latest". */
const installed = (models: string[], name: string) => models.includes(name) || models.includes(`${name}:latest`);
const seconds = (ms: number | null) => (ms === null ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function AiSettings() {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [edit, setEdit] = useState<{ draft: Draft; revision: number } | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [testing, setTesting] = useState(false);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/eb/ai", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setStatus((await response.json()) as AiStatus);
  }, []);
  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    const every = window.setInterval(() => void refresh(), 3000);
    return () => {
      window.clearTimeout(id);
      window.clearInterval(every);
    };
  }, [refresh]);

  async function send(command: AiCommand): Promise<boolean> {
    const response = await fetch("/api/eb/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as Reply | null;
    if (body?.settings) setStatus(body);
    const bad = !response?.ok || (command.type === "test" && body?.health.state !== "reachable");
    setMessage({ text: body?.error ?? body?.message ?? "The server did not answer. Nothing may have changed.", bad });
    return !!response?.ok;
  }

  if (!status) return <p className="muted">Loading the AI settings.</p>;
  const { settings, health, counts, jobs } = status;
  const draft = edit?.draft ?? draftOf(settings);
  const change = (patch: Partial<Draft>) => setEdit({ draft: { ...draft, ...patch }, revision: edit?.revision ?? settings.revision });
  const missing = health.state === "reachable" ? [settings.languageModel, settings.embeddingModel].filter((m) => !installed(health.models, m)) : [];

  return (
    <section aria-label="Local AI" className="panel card mb-6">
      <Heading
        level={2}
        title="Local AI"
        standfirst="Optional. It runs on the personal laptop and only suggests. The committee works fully without it, and nothing is ever sent to an outside service."
      />

      <p className="m-0" data-testid="ai-health" role="status">
        <b>{settings.suspended ? "Suspended. Nothing is being sent." : HEALTH[health.state]}.</b>{" "}
        {health.version && health.state === "reachable" && `Ollama ${health.version}. `}
        {health.latencyMs !== null && `Last reply in ${seconds(health.latencyMs)}. `}
        {health.lastSuccessAt && `Last reached ${when(health.lastSuccessAt)}. `}
        {health.lastError && `Last failure: ${health.lastError} (${health.failures} in a row). `}
        {status.retryAt && `Trying again at ${when(status.retryAt)}.`}
      </p>
      {missing.length > 0 && <p className="notice m-0">Not installed on the laptop: {missing.join(", ")}.</p>}
      {message && (
        <p className={`notice m-0 ${message.bad ? "live" : ""}`} role={message.bad ? "alert" : "status"}>
          {message.text}
        </p>
      )}
      <div className="row">
        <Button
          variant="quiet"
          disabled={testing || !!edit}
          onClick={() => {
            setTesting(true);
            void send({ type: "test" }).finally(() => setTesting(false));
          }}
        >
          {testing ? "Testing" : "Test the connection"}
        </Button>
        {settings.suspended ? (
          <Button variant="quiet" onClick={() => void send({ type: "resume" })}>
            Resume AI assistance
          </Button>
        ) : (
          <Button variant="live" onClick={() => void send({ type: "suspend" })}>
            Suspend AI now
          </Button>
        )}
      </div>

      <form
        className="panel"
        aria-label="AI configuration"
        onSubmit={(e) => {
          e.preventDefault();
          void send({ type: "settings", settings: draft, expectedRevision: edit?.revision ?? settings.revision }).then((ok) => ok && setEdit(null));
        }}
      >
        <Field id="ai-endpoint" label="Ollama address" help="This machine or a private network only. With the SSH tunnel, leave it as http://127.0.0.1:11434." value={draft.endpoint} onChange={(e) => change({ endpoint: e.target.value })} required />
        <div className="times">
          <Field id="ai-model" label="Language model" list="ai-models" value={draft.languageModel} onChange={(e) => change({ languageModel: e.target.value })} required />
          <Field id="ai-embed" label="Embedding model" list="ai-models" value={draft.embeddingModel} onChange={(e) => change({ embeddingModel: e.target.value })} required />
          <Field id="ai-context" label="Context size, in tokens" type="number" min={2048} max={8192} value={draft.contextTokens} onChange={(e) => change({ contextTokens: Number(e.target.value) })} required />
          <Field id="ai-timeout" label="Time limit, in seconds" type="number" min={10} max={600} value={draft.timeoutSeconds} onChange={(e) => change({ timeoutSeconds: Number(e.target.value) })} required />
        </div>
        <datalist id="ai-models">
          {health.models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <fieldset className="grid gap-2">
          <legend className="font-semibold">What may be asked</legend>
          {AI_FEATURE_KEYS.map((key) => (
            <label className="check" key={key}>
              <input type="checkbox" checked={draft.features[key]} onChange={(e) => change({ features: { ...draft.features, [key]: e.target.checked } })} />
              {AI_FEATURES[key]}
            </label>
          ))}
        </fieldset>
        <div className="row">
          <Button type="submit" variant="quiet" disabled={!edit}>
            Save AI settings
          </Button>
          {edit && (
            <Button variant="quiet" onClick={() => setEdit(null)}>
              Discard changes
            </Button>
          )}
        </div>
      </form>

      <h3 className="editorial-heading">Processing queue</h3>
      <p className="m-0" data-testid="ai-counts">
        {counts.running} running, {counts.pending} waiting, {counts.completed} done, {counts.failed} failed, {counts.cancelled} cancelled.
      </p>
      {counts.pending + counts.running > 0 && (
        <div className="row">
          <Gavel label="Cancel everything waiting" again="Press again to cancel" onConfirm={() => void send({ type: "cancel_all" })} />
        </div>
      )}
      <DataTable
        caption="AI requests, newest first"
        rows={jobs}
        empty={<p className="muted m-0">Nothing has been asked. Requests are made from the Amendment Ledger and the Document Registry.</p>}
        columns={[
          { header: "About", cell: (j) => j.subject },
          { header: "Question", cell: (j) => AI_FEATURES[j.kind] },
          { header: "State", cell: (j) => `${JOB_STATUS[j.status]}${j.status === "pending" && j.errorCode === "unreachable" ? " for the laptop" : ""}` },
          { header: "Attempts", cell: (j) => `${j.attempts} of ${j.maxAttempts}` },
          { header: "Took", cell: (j) => <span className="whitespace-nowrap">{seconds(j.latencyMs)}</span> },
          { header: "Diagnosis", cell: (j) => j.error },
          {
            header: "Action",
            cell: (j) =>
              j.status === "pending" || j.status === "running" ? (
                <Button variant="quiet" aria-label={`Cancel request ${j.id}`} onClick={() => void send({ type: "cancel", jobId: j.id })}>
                  Cancel
                </Button>
              ) : j.status !== "completed" ? (
                <Button variant="quiet" aria-label={`Try request ${j.id} again`} onClick={() => void send({ type: "retry", jobId: j.id })}>
                  Try again
                </Button>
              ) : null,
          },
        ]}
      />
    </section>
  );
}
