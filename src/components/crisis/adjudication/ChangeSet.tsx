/**
 * The change set that follows from one decision: every domain in one draft.
 * It uses the World Editor's own commands, so preview, conflict detection,
 * publication and history are the same. Nothing reaches anyone until published.
 */
import { useCallback, useEffect, useState } from "react";
import type { AdjudicationDesk } from "@/server/crisis/adjudication";
import type { EditorObject, EditorPage } from "@/server/crisis/editor";
import { Gavel } from "../../Gavel";
import { WorkspaceMap } from "../shell/context";
import { Button, Notice } from "../../ui";
import { DomainForm, titleOf, type DomainDraft } from "../directorate/DomainForm";
import { CONSEQUENCE_DOMAINS, DOMAINS, type DomainKind } from "../directorate/fields";
import { tidy } from "../editor/Rules";
import { Items } from "../shared";

const fingerprint = (o: EditorObject) => JSON.stringify([o.data, o.disclosure, o.delegationId]);
const OPS = { create: "New", update: "Change", retire: "Retire" } as const;

export function ChangeSet({ draftId, held, onEditing, onSettled }: { draftId: string; held: AdjudicationDesk["held"]; onEditing: (editing: boolean) => void; onSettled: () => void }) {
  const [page, setPage] = useState<EditorPage | null>(null);
  const [as, setAs] = useState("");
  const [kind, setKind] = useState<DomainKind>("geo_feature");
  const [target, setTarget] = useState("");
  const [form, setForm] = useState<DomainDraft | null>(null);
  const [files, setFiles] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const query = new URLSearchParams({ draft: draftId, ...(as && { as }) }).toString();
  const refresh = useCallback(async () => {
    const response = await fetch(`/api/eb/crisis/world?${query}`, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setPage((await response.json()) as EditorPage);
  }, [query]);
  useEffect(() => {
    const first = window.setTimeout(refresh, 0);
    const every = window.setInterval(refresh, 5000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [refresh]);
  const loadFiles = useCallback(async () => {
    const response = await fetch("/api/eb/crisis/attachments", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setFiles((await response.json()) as { id: string; name: string }[]);
  }, []);
  useEffect(() => {
    const first = window.setTimeout(loadFiles, 0);
    return () => window.clearTimeout(first);
  }, [loadFiles]);
  useEffect(() => onEditing(form !== null), [form, onEditing]);

  const draft = page?.drafts.find((d) => d.id === draftId);
  if (!page) return <p className="muted">Reading the draft…</p>;
  if (!draft) return <p className="muted">This draft has been published or discarded.</p>;
  const editing = !as && !page.closed;

  async function post(type: string, extra: object = {}) {
    setBusy(true);
    const response = await fetch("/api/eb/crisis/world", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, instanceId: page!.instanceId, draftId, expectedRevision: draft!.revision, ...extra }),
    }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (EditorPage & { error?: string }) | null;
    setBusy(false);
    if (!response?.ok || !body) {
      setError(body?.error ?? "The server did not answer. Nothing may have changed.");
      await refresh();
      return false;
    }
    setError("");
    if (type === "draft.publish" || type === "draft.discard") onSettled();
    else setPage(body);
    return true;
  }

  const existing = page.objects.filter((o) => o.kind === kind);
  function open() {
    const object = existing.find((o) => o.id === target);
    setError("");
    setForm({
      entityId: object?.id ?? null,
      seen: object ? fingerprint(object) : null,
      kind,
      delegationId: object?.delegationId ?? null,
      data: { ...DOMAINS[kind].initial, ...object?.data },
      rules: object?.disclosure ?? [],
    });
  }

  async function save() {
    if (!form) return;
    const current = form.entityId ? page!.objects.find((o) => o.id === form.entityId) : undefined;
    if (form.entityId && (!current || fingerprint(current) !== form.seen)) return setError("The other chair has changed this record since you opened it. Close the form and open it again.");
    const data = Object.fromEntries(Object.entries(form.data).filter(([, v]) => v !== undefined && v !== ""));
    // Text fields the record requires may not be left out altogether.
    for (const [key, value] of Object.entries(DOMAINS[form.kind].initial)) if (value === "" && data[key] === undefined) data[key] = "";
    const saved = await post("draft.put", {
      change: { op: form.entityId ? "update" : "create", ...(form.entityId && { entityId: form.entityId }), kind: form.kind, delegationId: form.delegationId, data, disclosure: tidy(form.rules) },
    });
    if (saved) setForm(null);
  }

  async function upload(file: File) {
    const body = new FormData();
    body.set("file", file);
    const response = await fetch("/api/eb/crisis/attachments", { method: "POST", body }).catch(() => null);
    const reply = (await response?.json().catch(() => null)) as { id?: string; error?: string } | null;
    if (!response?.ok || !reply?.id) return setError(reply?.error ?? "The file was not uploaded.");
    await loadFiles();
    setForm((f) => f && { ...f, data: { ...f.data, attachmentIds: [...((f.data.attachmentIds as string[] | undefined) ?? []), reply.id] } });
  }

  return (
    <div className="panel">
      {error && <Notice>{error}</Notice>}
      {page.problem && <Notice>This draft cannot be published as it stands: {page.problem}</Notice>}
      <ul className="records">
        {!draft.changes.length && <li className="muted">No change yet.</li>}
        {draft.changes.map((c) => (
          <li key={c.entityId} className="row">
            <span>
              {OPS[c.op]}: <b>{c.title}</b> <span className="muted">{DOMAINS[c.kind as DomainKind]?.label ?? c.kind.replaceAll("_", " ")}</span>
            </span>
            {editing && (
              <Button variant="quiet" disabled={busy} aria-label={`Take ${c.title} out of the draft`} onClick={() => void post("draft.remove", { entityId: c.entityId })}>
                Take out
              </Button>
            )}
          </li>
        ))}
      </ul>

      <div className="row">
        <div className="field">
          <label htmlFor="cs-as">Show the world as</label>
          <select
            id="cs-as"
            value={as}
            onChange={(e) => {
              setForm(null);
              setAs(e.target.value);
            }}
          >
            <option value="">The Board (edit)</option>
            <option value="public">Public and projector</option>
            {page.delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        {editing && (
          <>
            <div className="field">
              <label htmlFor="cs-kind">Consequence</label>
              <select
                id="cs-kind"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as DomainKind);
                  setTarget("");
                  setForm(null);
                }}
              >
                {CONSEQUENCE_DOMAINS.map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.kinds.map((k) => (
                      <option key={k} value={k}>
                        {DOMAINS[k].label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="field grow">
              <label htmlFor="cs-target">Record</label>
              <select id="cs-target" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">A new one</option>
                {existing.map((o) => (
                  <option key={o.id} value={o.id}>
                    {titleOf(o)}
                  </option>
                ))}
              </select>
            </div>
            <Button onClick={open}>Open</Button>
            {target && (
              <Gavel
                label="Retire it"
                disabled={busy}
                onConfirm={() => void post("draft.put", { change: { op: "retire", entityId: target, kind } }).then((ok) => ok && setTarget(""))}
              />
            )}
          </>
        )}
      </div>

      {as ? (
        <>
          <WorkspaceMap items={page.items} label="this draft applied" />
          <Items items={page.items} empty="This audience is shown nothing." />
        </>
      ) : (
        form && <DomainForm key={`${form.kind}:${form.entityId}`} form={form} objects={page.objects} delegations={page.delegations} files={files} busy={busy} onChange={setForm} onUpload={upload} onSave={save} onClose={() => setForm(null)} />
      )}

      {editing && held.length > 0 && (
        <section aria-label="Held developments">
          <h4 className="editorial-heading">Held developments awaiting the Board</h4>
          <ul className="records">
            {held.map((h) => {
              const object = page.objects.find((o) => o.id === h.entityId);
              return (
                <li key={h.entityId} className="row">
                  <span>
                    <b>{h.title}</b> <span className="muted">{h.timing === "conditional" ? h.triggerCondition || "conditional" : h.due ? "due now" : "delayed"}</span>
                  </span>
                  <Button
                    variant="quiet"
                    disabled={busy || !object}
                    onClick={() => object && void post("draft.put", { change: { op: "update", entityId: object.id, kind: "development", data: { ...object.data, occurred: true } } })}
                  >
                    Add to this draft as happened
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {editing && (
        <div className="row">
          <Button variant="quiet" disabled={busy || !draft.undoable} onClick={() => void post("draft.undo")}>
            Undo last edit
          </Button>
          <Gavel label="Publish these consequences" disabled={busy || !draft.changes.length || Boolean(page.problem)} onConfirm={() => void post("draft.publish")} />
          <Gavel label="Discard draft" disabled={busy} onConfirm={() => void post("draft.discard")} />
        </div>
      )}
    </div>
  );
}
