"use client";

/** Every published state of every record, and the way to correct one without erasing it. */
import { useCallback, useEffect, useState } from "react";
import type { Archive as Contents } from "@/server/crisis/archive";
import type { EditorPage } from "@/server/crisis/editor";
import { Gavel } from "../../Gavel";
import { Button, Field, Heading, Notice } from "../../ui";
import { useDirectorate } from "./context";

const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium" });
type Revision = Contents["revisions"][number];

export function Archive() {
  const { inspect, refresh } = useDirectorate();
  const [q, setQ] = useState("");
  const [before, setBefore] = useState<number | null>(null);
  const [found, setFound] = useState<Contents | null>(null);
  const [chosen, setChosen] = useState<Revision | null>(null);
  const [reason, setReason] = useState("");
  const [prepared, setPrepared] = useState<{ draftId: string; revision: number; title: string } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const query = new URLSearchParams({ ...(q && { q }), ...(before !== null && { before: String(before) }) });
    const response = await fetch(`/api/eb/crisis/directorate/archive?${query}`, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setFound((await response.json()) as Contents);
    else setError("The archive could not be read.");
  }, [q, before]);
  useEffect(() => {
    const first = window.setTimeout(load, 200);
    return () => window.clearTimeout(first);
  }, [load]);

  async function world(command: object): Promise<EditorPage | null> {
    const response = await fetch("/api/eb/crisis/world", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instanceId: found!.instanceId, ...command }) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (EditorPage & { error?: string }) | null;
    if (response?.ok && body) return body;
    setError(body?.error ?? "The server did not answer. Nothing may have changed.");
    return null;
  }

  async function prepare(r: Revision) {
    setBusy(true);
    setError(null);
    setMessage("");
    const title = `Correction: ${r.title}`.slice(0, 200);
    const created = await world({ type: "draft.create", title, basis: "correction", reason: reason.trim() });
    const draft = created?.drafts.find((d) => d.id === created.draftId);
    if (draft) {
      const restored = await world({ type: "draft.restore", draftId: draft.id, expectedRevision: draft.revision, entityId: r.entityId, revision: r.revision });
      const after = restored?.drafts.find((d) => d.id === draft.id);
      if (after) setPrepared({ draftId: after.id, revision: after.revision, title });
      // An empty draft left behind by a refusal is cleared away.
      else await world({ type: "draft.discard", draftId: draft.id, expectedRevision: draft.revision });
    }
    setBusy(false);
  }

  async function settle(type: "draft.publish" | "draft.discard") {
    if (!prepared) return;
    setBusy(true);
    const done = await world({ type, draftId: prepared.draftId, expectedRevision: prepared.revision });
    if (done) {
      setMessage(type === "draft.publish" ? "Correction published as a new revision. The earlier ones remain." : "Correction discarded. Nothing changed.");
      setPrepared(null);
      setChosen(null);
      setReason("");
      setError(null);
      await Promise.all([load(), refresh()]);
    }
    setBusy(false);
  }

  return (
    <>
      <Heading title="Historical Archive" standfirst="Published states are never altered or removed. A correction publishes an earlier state again, as a new revision with its reason." />
      {error && <Notice>{error}</Notice>}
      {message && <Notice>{message}</Notice>}
      <Field
        id="archive-q"
        label="Filter by title, kind, nation or chair"
        type="search"
        value={q}
        onChange={(e) => {
          setBefore(null);
          setQ(e.target.value);
        }}
      />
      {prepared && (
        <section className="panel" aria-label="Prepared correction">
          <h2 className="editorial-heading">{prepared.title}</h2>
          <p className="m-0">Drafted and not yet published. It is also in the World Editor.</p>
          <div className="row">
            <Gavel label="Publish correction" disabled={busy} onConfirm={() => void settle("draft.publish")} />
            <Button variant="quiet" disabled={busy} onClick={() => settle("draft.discard")}>
              Discard it
            </Button>
          </div>
        </section>
      )}
      <h2 className="editorial-heading">Published revisions</h2>
      {found && !found.revisions.length && <p className="muted">Nothing to show.</p>}
      <ul className="records">
        {found?.revisions.map((r) => {
          const open = chosen?.entityId === r.entityId && chosen.revision === r.revision;
          return (
            <li key={`${r.entityId}-${r.revision}`}>
              <button type="button" className="dir-row" aria-expanded={open} onClick={() => setChosen(open ? null : r)}>
                <b>{r.title}</b> revision {r.revision}
                {r.retired && " (retired)"}
                <span className="muted">
                  {[r.kind, r.nation, time.format(r.at), r.by, r.change].filter(Boolean).join(" · ")}
                </span>
              </button>
              {open && (
                <div>
                  {r.reason && <p className="m-0">Reason given: {r.reason}</p>}
                  <pre className="world-body">{JSON.stringify(r.data, null, 2)}</pre>
                  <div className="row">
                    {!r.nowRetired && (
                      <Button variant="quiet" onClick={() => inspect({ type: "record", id: r.entityId })}>
                        Inspect the current record
                      </Button>
                    )}
                    {!found.closed && !r.retired && !prepared && (
                      <>
                        <Field id="archive-reason" label="Why this state should be restored" value={reason} onChange={(e) => setReason(e.target.value)} />
                        <Button disabled={busy || !reason.trim()} onClick={() => prepare(r)}>
                          Prepare correction
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="row">
        {before !== null && (
          <Button variant="quiet" onClick={() => setBefore(null)}>
            Latest
          </Button>
        )}
        {found?.more && (
          <Button variant="quiet" onClick={() => setBefore(found.revisions.at(-1)!.worldRevision)}>
            Earlier revisions
          </Button>
        )}
      </div>
      <h2 className="editorial-heading">Actions (latest hundred)</h2>
      <ul className="records">
        {found?.events.map((e) => (
          <li key={e.id}>
            {time.format(e.at)} <b>{e.actor}</b> {e.action}
            {e.subject && <span className="muted"> · {e.subject}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}
