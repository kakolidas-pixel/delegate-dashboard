"use client";

/**
 * The Board's National Registry. Everything written here gathers in a shared draft
 * and reaches nobody until it is published.
 */
import { useCallback, useEffect, useState } from "react";
import type { EditorObject, EditorPage } from "@/server/crisis/editor";
import { Gavel } from "../../Gavel";
import { WorkspaceMap } from "../shell/context";
import { Button, Field, Notice } from "../../ui";
import { isInstallation, nameOf, RegisterView } from "../RegisterView";
import { tidy } from "../editor/Rules";
import { dataFrom, fingerprint, openForm, type Form, type FormKind, type Values } from "./form";
import { DelegateCardModal, initialsOf } from "./DelegateCardModal";
import { RecordForm } from "./RecordForm";
import { ResourceCatalog } from "./ResourceCatalog";

export function NationalRegistry({ initial }: { initial: EditorPage }) {
  const [page, setPage] = useState(initial);
  const [country, setCountry] = useState<number | null>(initial.delegations[0]?.id ?? null);
  const [draftId, setDraftId] = useState<string | null>(initial.drafts[0]?.id ?? null);
  const [form, setForm] = useState<Form | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [copying, setCopying] = useState<{ id: string; name: string; to: number } | null>(null);
  const [title, setTitle] = useState("");
  const [pack, setPack] = useState("");
  const [template, setTemplate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);

  const query = draftId ? `?draft=${draftId}` : "";
  const refresh = useCallback(async () => {
    const response = await fetch(`/api/eb/crisis/world${query}`, { cache: "no-store" }).catch(() => null);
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

  const draft = page.drafts.find((d) => d.id === draftId) ?? null;
  const editing = Boolean(draft) && !page.closed;

  async function post(path: "world" | "registry", command: object): Promise<boolean> {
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
  const inDraft = (path: "world" | "registry", type: string, extra: object = {}) => (draft ? post(path, { type, draftId: draft.id, expectedRevision: draft.revision, ...extra }) : Promise.resolve(false));

  const own = page.objects.filter((o) => o.delegationId === country && (o.kind === "national_profile" || o.kind === "formation" || o.kind === "equipment" || isInstallation(o)));
  const places = page.objects.filter((o) => o.kind === "geo_feature" && (!isInstallation(o) || o.delegationId === country || o.delegationId === null));
  const profile = own.find((o) => o.kind === "national_profile");
  const nameFor = (id: number | null) => page.delegations.find((d) => d.id === id)?.name ?? "";
  const shown = new Set([...own.map((o) => o.id), ...own.flatMap((o) => (typeof o.data.locationId === "string" ? [o.data.locationId] : []))]);

  function start(kind: FormKind, object?: EditorObject, preset?: Values) {
    setError(null);
    setCopying(null);
    setForm(openForm(kind, object, preset));
  }

  async function save() {
    if (!form || country === null) return;
    const current = form.entityId ? page.objects.find((o) => o.id === form.entityId) : undefined;
    if (form.entityId && (!current || fingerprint(current) !== form.seen)) return setError("This record has changed since you opened it. Close the form and open it again.");
    const result = dataFrom(form);
    if ("problem" in result) return setError(result.problem);
    const saved = await inDraft("registry", "record.save", { ...(form.entityId && { entityId: form.entityId }), kind: form.kind, delegationId: country, data: result.data, disclosure: tidy(form.rules) });
    if (saved) setForm(null);
  }

  async function importPackage() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(pack);
    } catch {
      return setError("That is not valid JSON. Nothing was imported.");
    }
    if (await inDraft("registry", "package.import", { delegationId: country, package: parsed })) setPack("");
  }

  const actions = (record: { id: string }) => {
    const object = own.find((o) => o.id === record.id);
    if (!editing || !object) return null;
    const name = nameOf(object);
    return (
      <span className="row">
        <Button variant="quiet" aria-label={`Edit ${name}`} onClick={() => start(object.kind as FormKind, object)}>
          Edit
        </Button>
        {object.kind === "formation" && (
          <>
            <Button variant="quiet" aria-label={`Add a formation under ${name}`} onClick={() => start("formation", undefined, { parentId: object.id })}>
              Add under
            </Button>
            <Button
              variant="quiet"
              aria-label={`Duplicate ${name}`}
              onClick={() => {
                setForm(null);
                setCopying({ id: object.id, name: `${name} (copy)`, to: country! });
              }}
            >
              Duplicate
            </Button>
          </>
        )}
        <Gavel label={`Retire ${name}`} disabled={busy} onConfirm={() => void inDraft("registry", "record.retire", { entityId: object.id })} />
      </span>
    );
  };

  if (page.instanceId === null) return <p>No crisis has been activated. Open a rehearsal on Crisis Administration to prepare national records.</p>;

  return (
    <div className="chamber-console">
      {error && <Notice>{error}</Notice>}
      {page.problem && <Notice>This draft cannot be published as it stands: {page.problem} The records below are the live ones.</Notice>}

      <div className="row">
        <div className="field">
          <label htmlFor="n-country">Country</label>
          <select
            id="n-country"
            value={country ?? ""}
            onChange={(e) => {
              setForm(null);
              setCopying(null);
              setCountry(Number(e.target.value));
            }}
          >
            {page.delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="n-draft">Draft</label>
          <select
            id="n-draft"
            value={draftId ?? ""}
            onChange={(e) => {
              setForm(null);
              setCopying(null);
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
        {draft ? (
          <>
            <Button variant="quiet" disabled={busy || !draft.undoable} onClick={() => inDraft("world", "draft.undo")}>
              Undo last record
            </Button>
            <Gavel label="Publish draft" disabled={busy || !draft.changes.length || Boolean(page.problem)} onConfirm={() => void inDraft("world", "draft.publish").then((ok) => ok && setForm(null))} />
            <Gavel label="Discard draft" disabled={busy} onConfirm={() => void inDraft("world", "draft.discard").then((ok) => ok && setForm(null))} />
          </>
        ) : (
          !page.closed && (
            <>
              <Field id="n-title" label="New draft title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <Button disabled={busy || !title.trim()} onClick={() => post("world", { type: "draft.create", title, basis: "preparation" }).then((ok) => ok && setTitle(""))}>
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

      {editing && !form && !copying && (
        <div className="row">
          <Button onClick={() => setCardOpen(true)}>Edit delegate card</Button>
          <Button variant="quiet" onClick={() => setCatalogOpen(true)}>
            Add resource
          </Button>
          {!profile && <Button variant="quiet" onClick={() => start("national_profile", undefined, { name: nameFor(country) })}>Add national profile</Button>}
          <Button variant="quiet" onClick={() => start("formation")}>
            Add formation
          </Button>
          <Button variant="quiet" onClick={() => start("equipment")}>
            Add equipment
          </Button>
          <Button variant="quiet" onClick={() => start("geo_feature")}>
            Add installation
          </Button>
        </div>
      )}

      {!form && !copying && (
        <section className="panel" aria-label="Delegations">
          <div className="del-roster" role="list">
            {page.delegations.map((d) => {
              const items = page.objects.filter((o) => o.delegationId === d.id);
              const resCount = items.filter((o) => o.kind === "equipment").length;
              const formCount = items.filter((o) => o.kind === "formation").length;
              const isSelected = d.id === country;
              return (
                <button
                  key={d.id}
                  type="button"
                  role="listitem"
                  className="del-roster-card"
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => {
                    setCountry(d.id);
                    setCardOpen(true);
                  }}
                >
                  <span className="del-roster-avatar" aria-hidden="true">
                    {initialsOf(d.name)}
                  </span>
                  <span className="del-roster-info">
                    <b>{d.name}</b>
                    <small className="muted">
                      {resCount} resources · {formCount} formations
                    </small>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {editing && copying && (
        <section className="panel" aria-label="Duplicate formation">
          <h2 className="editorial-heading">Duplicate formation</h2>
          <p className="muted m-0">Copies the formation and everything under it. Equipment is not copied.</p>
          <Field id="c-name" label="Name of the copy" value={copying.name} onChange={(e) => setCopying({ ...copying, name: e.target.value })} />
          <div className="field">
            <label htmlFor="c-to">For</label>
            <select id="c-to" value={copying.to} onChange={(e) => setCopying({ ...copying, to: Number(e.target.value) })}>
              {page.delegations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="row">
            <Button disabled={busy || !copying.name.trim()} onClick={() => inDraft("registry", "formation.duplicate", { entityId: copying.id, delegationId: copying.to, name: copying.name }).then((ok) => ok && setCopying(null))}>
              Duplicate
            </Button>
            <Button variant="quiet" onClick={() => setCopying(null)}>
              Cancel
            </Button>
          </div>
        </section>
      )}

      {editing && form && (
        <RecordForm form={form} own={own} places={places} delegations={page.delegations} busy={busy} onChange={setForm} onSave={() => void save()} onClose={() => setForm(null)} />
      )}

      <RegisterView records={own} actions={editing ? actions : undefined} />

      {editing && (
        <section className="panel" aria-label="Import and templates">
          <h2 className="editorial-heading">Import and templates</h2>
          {!profile && (
            <div className="row">
              <div className="field">
                <label htmlFor="n-template">Copy structure and parameters from</label>
                <select id="n-template" value={template} onChange={(e) => setTemplate(e.target.value)}>
                  <option value="">Choose a country</option>
                  {page.delegations
                    .filter((d) => page.objects.some((o) => o.kind === "national_profile" && o.delegationId === d.id))
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </div>
              <Button variant="quiet" disabled={busy || !template} onClick={() => inDraft("registry", "profile.duplicate", { from: Number(template), to: country })}>
                Copy profile
              </Button>
            </div>
          )}
          <div className="field">
            <label htmlFor="n-file">National package file (JSON)</label>
            <input
              id="n-file"
              type="file"
              accept=".json,application/json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 200 * 1024) return setError("That file is larger than 200 KB.");
                setPack(await file.text());
                e.target.value = "";
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="n-pack">Package</label>
            <textarea id="n-pack" rows={6} value={pack} onChange={(e) => setPack(e.target.value)} />
            <span className="help">Adds the whole package to {nameFor(country)} in this draft, or nothing.</span>
          </div>
          <Button variant="quiet" disabled={busy || !pack.trim()} onClick={() => void importPackage()}>
            Import into draft
          </Button>
        </section>
      )}

      <section className="panel" aria-label="National map">
        <h2 className="editorial-heading">On the map</h2>
        <WorkspaceMap items={page.items.filter((i) => shown.has(i.id))} label="the records listed in the registry" />
      </section>

      <DelegateCardModal
        key={country ?? "none"}
        open={cardOpen}
        onClose={() => setCardOpen(false)}
        delegation={page.delegations.find((d) => d.id === country) ?? null}
        profile={profile}
        own={own}
        editing={editing}
        busy={busy}
        onSaveProfile={async (patch) => {
          if (country === null) return false;
          const base = profile?.data ?? {};
          return inDraft("registry", "record.save", {
            ...(profile && { entityId: profile.id }),
            kind: "national_profile",
            delegationId: country,
            data: {
              ...base,
              name: patch.name,
              officialName: patch.officialName,
              capital: patch.capital,
              government: patch.government,
              briefing: patch.briefing,
            },
            disclosure: profile?.disclosure ?? [],
          });
        }}
        onUpdateResourceQty={async (record, nextQuantity) => {
          if (country === null) return false;
          return inDraft("registry", "record.save", {
            entityId: record.id,
            kind: "equipment",
            delegationId: country,
            data: {
              ...record.data,
              quantity: nextQuantity,
            },
            disclosure: record.disclosure ?? [],
          });
        }}
        onOpenResourceCatalog={() => setCatalogOpen(true)}
        onAddFormation={() => start("formation")}
        onEditRecord={(record) => start(record.kind as FormKind, record)}
      />

      <ResourceCatalog
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        existing={own}
        busy={busy}
        countryName={nameFor(country)}
        onAdd={async (payload) => {
          if (country === null) return false;
          return inDraft("registry", "record.save", {
            kind: "equipment",
            delegationId: country,
            data: {
              name: payload.name,
              category: payload.category,
              quantity: payload.quantity,
              unavailable: 0,
              allocations: [],
              condition: "operational",
              readiness: "ready",
              note: payload.note || undefined,
            },
            disclosure: [],
          });
        }}
      />
    </div>
  );
}
