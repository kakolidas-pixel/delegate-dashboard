"use client";

/**
 * The Board's editor for intelligence, space, cyber, economy and domestic records. Changes gather in
 * the same shared drafts as the World Editor and reach nobody until published.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { EditorObject, EditorPage, History } from "@/server/crisis/editor";
import { Gavel } from "../../Gavel";
import { WorkspaceMap } from "../shell/context";
import { Button, Field, Notice } from "../../ui";
import { DomainView } from "../DomainView";
import { tidy } from "../editor/Rules";
import { DomainForm, titleOf, type DomainDraft, type FileRef } from "./DomainForm";
import { DOMAINS, type DomainKind } from "./fields";

const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "medium" });
const fingerprint = (o: EditorObject) => JSON.stringify([o.data, o.disclosure, o.delegationId]);
const attachment = (id: string) => `/api/eb/crisis/attachments?id=${id}`;

/** What a section's own panel is given. `send` writes a registry command to the chosen draft. */
export type PanelContext = { page: EditorPage; editing: boolean; busy: boolean; send: (command: { type: string; [key: string]: unknown }) => Promise<boolean> };

export function Directorate({ initial, kinds, panel }: { initial: EditorPage; kinds: DomainKind[]; panel?: (context: PanelContext) => ReactNode }) {
  const [page, setPage] = useState(initial);
  const [as, setAs] = useState("");
  const [draftId, setDraftId] = useState<string | null>(initial.drafts[0]?.id ?? null);
  const [form, setForm] = useState<DomainDraft | null>(null);
  const [past, setPast] = useState<{ title: string; revisions: History } | null>(null);
  const [files, setFiles] = useState<FileRef[]>([]);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);

  const query = new URLSearchParams({ ...(as && { as }), ...(draftId && { draft: draftId }) }).toString();
  const refresh = useCallback(async () => {
    const response = await fetch(`/api/eb/crisis/world?${query}`, { cache: "no-store" }).catch(() => null);
    setLost(!response?.ok);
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
    if (response?.ok) setFiles((await response.json()) as FileRef[]);
  }, []);
  const reports = kinds.includes("intelligence");
  useEffect(() => {
    if (!reports) return;
    const first = window.setTimeout(loadFiles, 0);
    return () => window.clearTimeout(first);
  }, [reports, loadFiles]);

  const draft = page.drafts.find((d) => d.id === draftId) ?? null;
  const editing = Boolean(draft) && !page.closed && !as;

  async function post(command: object, path: "world" | "registry" = "world"): Promise<boolean> {
    setBusy(true);
    const response = await fetch(`/api/eb/crisis/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ instanceId: page.instanceId, ...command }) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (EditorPage & { error?: string }) | null;
    setBusy(false);
    if (!response?.ok || !body) {
      setError(body?.error ?? "The server did not answer. Nothing may have changed.");
      await refresh();
      return false;
    }
    setError(null);
    setPage(body);
    setDraftId(body.draftId);
    return true;
  }
  const inDraft = (type: string, extra: object = {}) => (draft ? post({ type, draftId: draft.id, expectedRevision: draft.revision, ...extra }) : Promise.resolve(false));

  const send: PanelContext["send"] = (command) => (draft ? post({ ...command, draftId: draft.id, expectedRevision: draft.revision }, "registry") : Promise.resolve(false));

  function start(kind: DomainKind, object?: EditorObject) {
    setError(null);
    setPast(null);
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
    const current = form.entityId ? page.objects.find((o) => o.id === form.entityId) : undefined;
    if (form.entityId && (!current || fingerprint(current) !== form.seen)) return setError("This record has changed since you opened it. Close the form and open it again.");
    // A choice left empty is left out, not sent as an empty value.
    const data = Object.fromEntries(Object.entries(form.data).filter(([, v]) => v !== undefined));
    const saved = await inDraft("draft.put", {
      change: { op: form.entityId ? "update" : "create", ...(form.entityId && { entityId: form.entityId }), kind: form.kind, delegationId: form.delegationId, data, disclosure: tidy(form.rules) },
    });
    if (saved) setForm(null);
  }

  async function upload(file: File) {
    setBusy(true);
    const body = new FormData();
    body.set("file", file);
    const response = await fetch("/api/eb/crisis/attachments", { method: "POST", body }).catch(() => null);
    const reply = (await response?.json().catch(() => null)) as (FileRef & { error?: string }) | null;
    setBusy(false);
    if (!response?.ok || !reply) return setError(reply?.error ?? "The file was not uploaded.");
    setError(null);
    await loadFiles();
    setForm((f) => f && { ...f, data: { ...f.data, attachmentIds: [...((f.data.attachmentIds as string[] | undefined) ?? []), reply.id] } });
  }

  async function showHistory(object: EditorObject) {
    const response = await fetch(`/api/eb/crisis/world?history=${object.id}`, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setPast({ title: titleOf(object), revisions: (await response.json()) as History });
  }

  function retire(object: EditorObject) {
    // A record only the draft holds is simply taken out of it.
    const created = draft?.changes.some((c) => c.entityId === object.id && c.op === "create");
    void (created ? inDraft("draft.remove", { entityId: object.id }) : inDraft("draft.put", { change: { op: "retire", entityId: object.id, kind: object.kind } }));
  }

  if (page.instanceId === null) return <p>No crisis has been activated. Open a rehearsal on Crisis Administration to prepare records.</p>;
  const owner = (id: number | null) => page.delegations.find((d) => d.id === id)?.name;

  return (
    <div className="chamber-console">
      {error && <Notice>{error}</Notice>}
      {page.problem && <Notice>This draft cannot be published as it stands: {page.problem} The records below are the live ones.</Notice>}

      <div className="row">
        <div className="field">
          <label htmlFor="s-draft">Draft</label>
          <select
            id="s-draft"
            value={draftId ?? ""}
            onChange={(e) => {
              setForm(null);
              setDraftId(e.target.value || null);
            }}
          >
            <option value="">None: the live records</option>
            {page.drafts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} ({d.changes.length})
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="s-as">Show the world as</label>
          <select
            id="s-as"
            value={as}
            onChange={(e) => {
              setForm(null);
              setPast(null);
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
        {draft ? (
          <>
            <Button variant="quiet" disabled={busy || !draft.undoable} onClick={() => inDraft("draft.undo")}>
              Undo last edit
            </Button>
            <Gavel label="Publish draft" disabled={busy || !draft.changes.length || Boolean(page.problem)} onConfirm={() => void inDraft("draft.publish").then((ok) => ok && setForm(null))} />
            <Gavel label="Discard draft" disabled={busy} onConfirm={() => void inDraft("draft.discard").then((ok) => ok && setForm(null))} />
          </>
        ) : (
          !page.closed && (
            <>
              <Field id="s-title" label="New draft title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <Button disabled={busy || !title.trim()} onClick={() => post({ type: "draft.create", title, basis: "preparation" }).then((ok) => ok && setTitle(""))}>
                Start draft
              </Button>
            </>
          )
        )}
      </div>
      <p className="muted m-0">
        {page.title}
        {page.rehearsal && " (rehearsal: delegations see nothing of it)"}. {draft ? "You are looking at the draft. Delegations still see the published records." : "Start or choose a draft to make changes."}
        {lost && " Not connected: this may be out of date."}
      </p>

      {as ? (
        <>
          <WorkspaceMap items={page.items} label="the audience preview" />
          <DomainView items={page.items} fileHref={attachment} />
        </>
      ) : (
        <>
          {panel?.({ page, editing, busy, send })}
          {form && <DomainForm form={form} objects={page.objects} delegations={page.delegations} files={files} busy={busy} onChange={setForm} onUpload={upload} onSave={save} onClose={() => setForm(null)} />}
          {kinds.map((kind) => {
            const rows = page.objects.filter((o) => o.kind === kind);
            return (
              <section key={kind} className="panel" aria-label={DOMAINS[kind].label}>
                <h2 className="editorial-heading">
                  {DOMAINS[kind].label[0]!.toUpperCase() + DOMAINS[kind].label.slice(1)} records
                </h2>
                {!rows.length && <p className="muted m-0">None recorded.</p>}
                <ul className="records">
                  {rows.map((o) => (
                    <li key={o.id}>
                      <span>
                        <b>{titleOf(o)}</b> <span className="muted">{[owner(o.delegationId), o.disclosure.length ? `${o.disclosure.length} disclosure rules` : "no disclosure rule", o.data.misleading === true && "misleading"].filter(Boolean).join(", ")}</span>
                      </span>
                      <span className="row">
                        {editing && (
                          <>
                            <Button variant="quiet" aria-label={`Edit ${titleOf(o)}`} onClick={() => start(kind, o)}>
                              Edit
                            </Button>
                            <Gavel label={`Retire ${titleOf(o)}`} disabled={busy} onConfirm={() => retire(o)} />
                          </>
                        )}
                        <Button variant="quiet" aria-label={`History of ${titleOf(o)}`} onClick={() => showHistory(o)}>
                          History
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
                {editing && !form && <Button onClick={() => start(kind)}>Add {DOMAINS[kind].label}</Button>}
              </section>
            );
          })}
          {past && (
            <section className="panel" aria-label="History">
              <h2 className="editorial-heading">Published history: {past.title}</h2>
              {!past.revisions.length && <p className="muted m-0">Not yet published.</p>}
              <ul className="records">
                {past.revisions.map((r) => (
                  <li key={r.revision}>
                    <span>
                      <b>Revision {r.revision}</b> {time.format(r.at)}
                      {r.retired && ", retired"}
                    </span>
                    <details>
                      <summary>Record as published</summary>
                      <pre className="world-body">{JSON.stringify(r.data, null, 2)}</pre>
                    </details>
                  </li>
                ))}
              </ul>
              <Button variant="quiet" onClick={() => setPast(null)}>
                Close history
              </Button>
            </section>
          )}
        </>
      )}
    </div>
  );
}
