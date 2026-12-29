"use client";

/** The Board's reading of submissions and the diplomatic registry. Authorship shown here is confidential. */
import { useEffect, useState } from "react";
import { TYPE_LABELS, type BoardCommand, type BoardDesk as Data, type BoardRecord } from "@/lib/crisis/documents";
import { ACTOR_CATEGORIES } from "@/lib/crisis/types";
import { Button, Heading } from "../../ui";
import { SharedList } from "./Desk";
import { Responses, RichView, Signatures, when } from "./parts";

const POLL_MS = 8000;
const URL_ = "/api/eb/crisis/documents";
type Run = (command: BoardCommand) => Promise<boolean>;
type Doc = Data["documents"][number];

export function BoardDesk({ initial, mode }: { initial: Data; mode: "submissions" | "diplomacy" }) {
  const [desk, setDesk] = useState(initial);
  const [error, setError] = useState("");

  useEffect(() => {
    const every = window.setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const response = await fetch(URL_, { cache: "no-store" }).catch(() => null);
      if (response?.ok) setDesk((await response.json()) as Data);
    }, POLL_MS);
    return () => window.clearInterval(every);
  }, []);

  const run: Run = async (command) => {
    const response = await fetch(URL_, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (Data & { error?: string }) | null;
    if (!response?.ok || !body) {
      setError(body?.error ?? "Not connected. Nothing was done.");
      return false;
    }
    setError("");
    setDesk(body);
    return true;
  };

  const agreements = mode === "diplomacy";
  const documents = desk.documents.filter((d) => (d.type === "agreement") === agreements);
  return (
    <>
      <Heading
        title={agreements ? "Diplomatic Registry" : "Submissions"}
        standfirst={
          agreements
            ? "Agreements, relationships, external actors and intelligence sharing. A signature is a commitment: it changes nothing in the world until the Board does."
            : "Directives, communiqués and press releases as submitted. The order they arrived in does not decide what happened first. Authorship is confidential."
        }
      />
      {!desk.instanceId && <p>No crisis has been activated.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="chamber-console">
        <section className="panel" aria-label={agreements ? "Agreements" : "Submitted documents"}>
          <h2 className="editorial-heading">{agreements ? "Agreements" : "Submitted documents"}</h2>
          {!documents.length && <p className="muted m-0">Nothing yet.</p>}
          <ul className="records">
            {documents.map((d) => (
              <li key={d.id}>
                <Submission doc={d} desk={desk} run={run} />
              </li>
            ))}
          </ul>
        </section>
        {agreements && desk.instanceId && (
          <>
            <Records desk={desk} kind="diplomatic" run={run} />
            <Records desk={desk} kind="external_actor" run={run} />
            <section className="panel" aria-label="Intelligence shared between delegations">
              <h2 className="editorial-heading">Intelligence shared</h2>
              <SharedList reports={desk.shares} line={(r) => `${r.from} to ${r.to}`} empty="Nothing has been shared." />
            </section>
          </>
        )}
      </div>
    </>
  );
}

function Submission({ doc, desk, run }: { doc: Doc; desk: Data; run: Run }) {
  const version = doc.versions.find((v) => v.number === doc.submittedVersion)!;
  return (
    <details>
      <summary>
        <b>{version.title}</b> · {TYPE_LABELS[doc.type]} · {doc.author} · {doc.status}
        {doc.submittedAt !== null && ` · ${when(doc.submittedAt)}`}
        {version.attribution !== "attributed" && ` · ${version.attribution}`}
      </summary>
      <div className="panel card">
        <p className="muted m-0">
          Written by {doc.author} (confidential). Version {version.number}.
          {version.attribution === "pseudonymous" && ` Pseudonym: ${version.pseudonym}.`}
          {version.addressee && ` To: ${version.addressee}.`}
          {version.actorIds.length > 0 && ` Directory addressees: ${version.actorIds.map((id) => String(desk.records.find((r) => r.id === id)?.data.name ?? "retired entry")).join(", ")}.`}
          {version.locationIds.length > 0 && ` Places: ${version.locationIds.map((id) => desk.places.find((p) => p.id === id)?.name ?? "retired place").join(", ")}.`}
          {(version.customPoints?.length ?? 0) > 0 && ` Custom map points: ${version.customPoints!.map((pt) => `${pt.label ? `${pt.label} ` : ""}(${pt.coordinates[1].toFixed(3)}°, ${pt.coordinates[0].toFixed(3)}°)`).join(", ")}.`}
        </p>
        <RichView value={version.body} />
        {version.files.map((f) => (
          <a key={f.id} href={`/api/eb/crisis/attachments?id=${f.id}`}>
            {f.name}
          </a>
        ))}
        <Signatures version={version} />
        {doc.versions.length > 1 && (
          <details>
            <summary>Earlier versions</summary>
            {doc.versions
              .filter((v) => v.number !== version.number)
              .map((v) => (
                <div key={v.number}>
                  <h3 className="editorial-heading">
                    {v.number}. {v.title}
                  </h3>
                  <RichView value={v.body} />
                  <Signatures version={v} />
                </div>
              ))}
          </details>
        )}
        <details>
          <summary>Record</summary>
          <ul className="m-0 pl-5">
            {doc.events.map((e, i) => (
              <li key={i}>
                {when(e.at)}: {e.type.replace("_", " ")}, version {e.version}, {e.by}
                {e.reason && `. ${e.reason}`}
              </li>
            ))}
          </ul>
        </details>
        <Responses responses={doc.responses} />
        {doc.type === "communique" && <Respond doc={doc} desk={desk} run={run} />}
        {doc.type === "press_release" && doc.status !== "withdrawn" && <Publish key={version.number} doc={doc} desk={desk} run={run} />}
        {doc.type === "agreement" && doc.status !== "terminated" && <Terminate doc={doc} run={run} />}
      </div>
    </details>
  );
}

function Respond({ doc, desk, run }: { doc: Doc; desk: Data; run: Run }) {
  const version = doc.versions.find((v) => v.number === doc.submittedVersion)!;
  const actor = desk.records.find((r) => r.id === version.actorIds[0]);
  const [from, setFrom] = useState(String(actor?.data.name ?? version.addressee));
  const [body, setBody] = useState("");
  return (
    <form
      className="panel"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run({ type: "respond", documentId: doc.id, fromName: from, body })) setBody("");
      }}
    >
      <div className="field">
        <label htmlFor={`from-${doc.id}`}>Reply as</label>
        <input id={`from-${doc.id}`} value={from} required maxLength={200} onChange={(e) => setFrom(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor={`reply-${doc.id}`}>Reply, seen by the signatories only</label>
        <textarea id={`reply-${doc.id}`} rows={4} value={body} required maxLength={20000} onChange={(e) => setBody(e.target.value)} />
      </div>
      <div className="row">
        <Button type="submit">Send inside the simulation</Button>
      </div>
    </form>
  );
}

/** The byline is the server's: shown here so the Board sees what readers will. */
function Publish({ doc, desk, run }: { doc: Doc; desk: Data; run: Run }) {
  const version = doc.versions.find((v) => v.number === doc.submittedVersion)!;
  const [audience, setAudience] = useState<"public" | "all">("public");
  // Places can point at an author, so none is carried over for an unattributed release unless ticked.
  const [places, setPlaces] = useState<string[]>(version.attribution === "attributed" ? version.locationIds.filter((id) => desk.places.some((p) => p.id === id)) : []);
  const byline =
    version.attribution === "anonymous" ? "Anonymous" : version.attribution === "pseudonymous" ? version.pseudonym : version.signatures.filter((s) => !s.withdrawn).map((s) => s.name).join(", ");
  return (
    <fieldset className="panel">
      <legend className="editorial-heading">Publish</legend>
      {doc.releases.length > 0 && <p className="m-0">Already published {doc.releases.length} time(s). Retire a publication in World Situation.</p>}
      <p className="m-0">
        Readers will see the title, the text and the byline <b>{byline}</b>. Files are not published. Read the text for anything that identifies the author.
      </p>
      <div className="field">
        <label htmlFor={`aud-${doc.id}`}>Release to</label>
        <select id={`aud-${doc.id}`} value={audience} onChange={(e) => setAudience(e.target.value as "public" | "all")}>
          <option value="public">Public and projector</option>
          <option value="all">All delegations only</option>
        </select>
      </div>
      {version.locationIds
        .filter((id) => desk.places.some((p) => p.id === id))
        .map((id) => (
          <label key={id} className="block">
            <input type="checkbox" checked={places.includes(id)} onChange={(e) => setPlaces(e.target.checked ? [...places, id] : places.filter((p) => p !== id))} /> Pin at {desk.places.find((p) => p.id === id)!.name}
          </label>
        ))}
      <div className="row">
        <Button onClick={() => window.confirm(`Publish “${version.title}” as ${byline}?`) && void run({ type: "publish", documentId: doc.id, version: version.number, audience, locationIds: places })}>Publish</Button>
      </div>
    </fieldset>
  );
}

function Terminate({ doc, run }: { doc: Doc; run: Run }) {
  const [reason, setReason] = useState("");
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (window.confirm("Record this agreement as terminated? This cannot be undone.")) void run({ type: "terminate", documentId: doc.id, reason });
      }}
    >
      <div className="field grow">
        <label htmlFor={`end-${doc.id}`}>Record termination, with a reason the parties will see</label>
        <input id={`end-${doc.id}`} value={reason} required maxLength={2000} onChange={(e) => setReason(e.target.value)} />
      </div>
      <Button type="submit">Record termination</Button>
    </form>
  );
}

const RELATION_TYPES = ["relationship", "agreement", "commitment"] as const;
const SIGHT = { keep: "Keep as it is", board: "Board only", parties: "The parties", all: "All delegations", public: "Public and projector" } as const;
type Sight = keyof typeof SIGHT;

function Records({ desk, kind, run }: { desk: Data; kind: BoardRecord["kind"]; run: Run }) {
  const actors = kind === "external_actor";
  const blank = { entityId: undefined as string | undefined, name: "", type: actors ? "international_organisation" : "relationship", status: "", body: "", parties: [] as number[], sight: (actors ? "all" : "board") as Sight };
  const [form, setForm] = useState(blank);
  const set = (part: Partial<typeof blank>) => setForm((f) => ({ ...f, ...part }));
  const records = desk.records.filter((r) => r.kind === kind);

  const save = async () => {
    const old = records.find((r) => r.id === form.entityId);
    const disclosure =
      form.sight === "keep"
        ? old!.disclosure
        : form.sight === "board"
          ? []
          : form.sight === "parties"
            ? [{ audience: "selected", delegations: form.parties, level: "full" }]
            : [{ audience: form.sight, delegations: [], level: "full" }];
    const data = actors
      ? { name: form.name, category: form.type, body: form.body, boardNote: String(old?.data.boardNote ?? "") }
      : { title: form.name, type: form.type, parties: form.parties, status: form.status, body: form.body };
    if (await run({ type: "record.save", kind, entityId: form.entityId, data, disclosure })) setForm(blank);
  };

  return (
    <section className="panel" aria-label={actors ? "External actor directory" : "Relationship records"}>
      <h2 className="editorial-heading">{actors ? "External actors" : "Relationships and commitments"}</h2>
      {actors && <p className="muted m-0">Simulated only. Delegations may address those released to them. Nothing is ever sent to anyone real.</p>}
      <ul className="records">
        {records.map((r) => (
          <li key={r.id} className="row">
            <span>
              <b>{String(r.data.name ?? r.data.title)}</b> · {actors ? ACTOR_CATEGORIES[r.data.category as keyof typeof ACTOR_CATEGORIES] : `${r.data.type}: ${r.data.status}`}
            </span>
            <span>
              <Button
                variant="quiet"
                onClick={() =>
                  setForm({
                    entityId: r.id,
                    name: String(r.data.name ?? r.data.title),
                    type: String(r.data.category ?? r.data.type),
                    status: String(r.data.status ?? ""),
                    body: String(r.data.body ?? ""),
                    parties: (r.data.parties as number[]) ?? [],
                    sight: "keep",
                  })
                }
              >
                Edit
              </Button>
              <Button variant="quiet" onClick={() => window.confirm("Retire this record? Its history is kept.") && void run({ type: "record.retire", entityId: r.id })}>
                Retire
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="row">
          <div className="field grow">
            <label htmlFor={`${kind}-name`}>{actors ? "Name" : "Title"}</label>
            <input id={`${kind}-name`} value={form.name} required maxLength={200} onChange={(e) => set({ name: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor={`${kind}-type`}>Sort</label>
            <select id={`${kind}-type`} value={form.type} onChange={(e) => set({ type: e.target.value })}>
              {(actors ? Object.entries(ACTOR_CATEGORIES) : RELATION_TYPES.map((t) => [t, t] as const)).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {!actors && (
            <div className="field">
              <label htmlFor={`${kind}-status`}>Standing</label>
              <input id={`${kind}-status`} value={form.status} required maxLength={200} onChange={(e) => set({ status: e.target.value })} />
            </div>
          )}
        </div>
        {!actors && (
          <fieldset className="electorate">
            <legend>Parties</legend>
            {desk.delegations.map((d) => (
              <label key={d.id} className="block">
                <input type="checkbox" checked={form.parties.includes(d.id)} onChange={(e) => set({ parties: e.target.checked ? [...form.parties, d.id] : form.parties.filter((p) => p !== d.id) })} /> {d.name}
              </label>
            ))}
          </fieldset>
        )}
        <div className="field">
          <label htmlFor={`${kind}-body`}>Description</label>
          <textarea id={`${kind}-body`} rows={3} value={form.body} maxLength={20000} onChange={(e) => set({ body: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={`${kind}-sight`}>Seen by</label>
          <select id={`${kind}-sight`} value={form.sight} onChange={(e) => set({ sight: e.target.value as Sight })}>
            {(Object.entries(SIGHT) as [Sight, string][])
              .filter(([id]) => (id !== "keep" || form.entityId) && (id !== "parties" || !actors))
              .map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
          </select>
        </div>
        <div className="row">
          <Button type="submit">{form.entityId ? "Publish changes" : "Publish record"}</Button>
          {form.entityId && (
            <Button variant="quiet" onClick={() => setForm(blank)}>
              Cancel
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
