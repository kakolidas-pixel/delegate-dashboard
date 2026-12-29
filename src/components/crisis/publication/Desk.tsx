"use client";

import Link from "next/link";

/** The Publication Desk: compose, combine, preview as each reader, publish once. */
import { useState } from "react";
import { PUBLICATION_CATEGORIES } from "@/lib/crisis/types";
import { CATEGORY_LABELS } from "@/lib/crisis/publication";
import type { Desk, PackageView, Preview } from "@/server/crisis/publication";
import { Button, Heading, Notice } from "../../ui";
import { blankItem, Composer, type Item } from "./Composer";
import { conferenceLabel, confirmed, URL_, useDesk, type Run } from "./shared";

export function PublicationDesk({ initial, opened = null }: { initial: Desk | null; opened?: string | null }) {
  const { desk, run, error, lost } = useDesk(initial);
  const [chosen, setChosen] = useState<string | null>(opened);
  const [title, setTitle] = useState("");
  const open = desk?.packages.filter((p) => p.status === "draft") ?? [];
  const published = desk?.packages.filter((p) => p.status === "published") ?? [];
  const current = desk?.packages.find((p) => p.id === chosen);

  return (
    <>
      <Heading title="Publication Desk" standfirst="Put together what is to be told and what is to change, read it as each audience would, then publish all of it at once." />
      {!desk && <p>No crisis has been activated.</p>}
      {desk?.rehearsal && <p className="muted">Rehearsal: delegations see nothing of it.</p>}
      {error && <Notice>{error}</Notice>}
      {lost && <Notice>Not connected. What is shown may be out of date.</Notice>}
      {desk && (
        <div className="pub-desk">
          <div className="pub-sidebar">
            <section className="pub-section" aria-label="Packages">
              <h2 className="editorial-heading">In preparation</h2>
              {!open.length && <p className="muted m-0">Nothing in preparation.</p>}
              <ul className="records pub-list">
                {open.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="adjudication-file" aria-current={p.id === chosen ? "true" : undefined} onClick={() => setChosen(p.id)}>
                      <b>{p.title}</b>
                      <span className="muted">
                        {p.items.length + p.responses.length} composed · {p.attached.length} drafts
                        {p.validation?.errors.length ? " · cannot be published yet" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {desk.status !== "concluded" && (
                <form
                  className="pub-new-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const done = await run({ type: "package.create", title });
                    if (done?.packageId) {
                      setChosen(done.packageId);
                      setTitle("");
                    }
                  }}
                >
                  <div className="field">
                    <label htmlFor="new-package">New package</label>
                    <input id="new-package" placeholder="Package name" value={title} required maxLength={200} onChange={(e) => setTitle(e.target.value)} />
                  </div>
                  <Button type="submit">Start package</Button>
                </form>
              )}
            </section>
            <section className="pub-section" aria-label="Published">
              <h2 className="editorial-heading">Published</h2>
              {!published.length && <p className="muted m-0">Nothing yet.</p>}
              <ul className="records">
                {published.map((p) => (
                  <li key={p.id}>
                    <details>
                      <summary>
                        <b>{p.title}</b>
                        <span className="muted block text-sm">
                          {conferenceLabel(p.publishedAt!)} · {p.publishedBy}
                        </span>
                      </summary>
                      <ul className="m-0 pl-5">
                        {p.published.map((r) => (
                          <li key={`${r.entityId}-${r.revision}`}>
                            {r.title}: {r.retired ? "retired" : `revision ${r.revision}`}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div className="pub-detail">
            {current?.status === "draft" ? <Package key={current.id} pack={current} desk={desk} run={run} /> : <p className="muted m-0 pub-section">Open a package from the list to work on it.</p>}
          </div>
        </div>
      )}
    </>
  );
}

function Package({ pack, desk, run }: { pack: PackageView; desk: Desk; run: Run }) {
  const [item, setItem] = useState<Item | null>(null);
  const [draftId, setDraftId] = useState("");
  const [live, setLive] = useState("");
  const [reply, setReply] = useState({ documentId: "", fromName: "", body: "" });
  const at = { packageId: pack.id, expectedRevision: pack.revision };
  const check = pack.validation;
  const scheduled = desk.schedules.find((s) => s.packageId === pack.id && (s.status === "scheduled" || s.status === "review"));
  const titleOf = (data: Record<string, unknown>) => String(data.title ?? data.name ?? "Untitled");

  return (
    <div className="panel">
      <h2 className="editorial-heading">{pack.title}</h2>
      {scheduled && (
        <p className="m-0">
          Scheduled as “{scheduled.title}”. {scheduled.lapsed && <b>Edited since it was approved: it will wait for review.</b>} <Link href="/crisis/events">Event Scheduler</Link>
        </p>
      )}

      <section className="pub-section" aria-label="Composed here">
        <div className="pub-section-head">
          <h3 className="editorial-heading">Composed here</h3>
          {!item && <Button variant="live" onClick={() => setItem(blankItem())}>Compose new</Button>}
        </div>
        {!pack.items.length && <p className="muted m-0">No articles or developments yet.</p>}
        {pack.items.length > 0 && (
          <ul className="records">
            {pack.items.map((c) => (
              <li key={c.entityId} className="pub-item">
                <div className="pub-item-info">
                  <b>{titleOf(c.data)}</b>
                  <span className="muted block text-sm">
                    {c.op === "retire" ? "Withdraws" : c.op === "update" ? "Revises" : "New"} ·{" "}
                    {c.kind === "publication" ? CATEGORY_LABELS[PUBLICATION_CATEGORIES.find((x) => x === c.data.category) ?? "news"] : c.kind === "development" ? "Development" : `Held ${c.kind.replace("_", " ")} (prepared in the scenario)`}
                  </span>
                </div>
                <div className="pub-item-actions">
                  {c.op !== "retire" && (c.kind === "publication" || c.kind === "development") && (
                    <Button variant="quiet" onClick={() => setItem({ entityId: c.entityId, kind: c.kind as Item["kind"], data: c.data, disclosure: c.disclosure })}>
                      Edit
                    </Button>
                  )}
                  <Button variant="quiet" onClick={() => void run({ type: "item.remove", ...at, entityId: c.entityId })}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {item ? (
          <Composer
            key={item.entityId ?? "new"}
            item={item}
            desk={desk}
            onCancel={() => setItem(null)}
            onSave={async (next) => {
              const { entityId, kind, data, disclosure } = next;
              if (await run({ type: "item.save", ...at, entityId, kind, data, disclosure })) setItem(null);
            }}
          />
        ) : (
          desk.live.length > 0 && (
            <div className="pub-existing">
              <div className="field grow">
                <label htmlFor="live-item">Revise or withdraw an existing item</label>
                <select id="live-item" value={live} onChange={(e) => setLive(e.target.value)}>
                  <option value="">Choose one</option>
                  {desk.live.map((l) => (
                    <option key={l.id} value={l.id}>
                      {titleOf(l.data)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="pub-item-actions">
                <Button
                  variant="quiet"
                  disabled={!live}
                  onClick={() => {
                    const found = desk.live.find((l) => l.id === live)!;
                    setItem({ entityId: found.id, kind: found.kind as Item["kind"], data: found.data, disclosure: found.disclosure });
                  }}
                >
                  Revise
                </Button>
                <Button variant="quiet" disabled={!live} onClick={() => void run({ type: "item.retire", ...at, entityId: live })}>
                  Withdraw
                </Button>
              </div>
            </div>
          )
        )}
      </section>

      <section className="pub-section" aria-label="Drafts from elsewhere">
        <h3 className="editorial-heading">World changes drafted elsewhere</h3>
        <p className="muted m-0">Adjudicated consequences, map revisions and national changes. They publish with this package and cannot be published apart from it.</p>
        <ul className="records">
          {pack.attached.map((d) => (
            <li key={d.id}>
              <span className="row">
                <b>{d.title}</b>
                <span className="muted">{d.basis}</span>
                <Button variant="quiet" onClick={() => void run({ type: "draft.detach", ...at, draftId: d.id })}>
                  Take out
                </Button>
              </span>
              <ul className="m-0 pl-5">
                {d.changes.map((c) => (
                  <li key={c.entityId}>
                    {c.op} {c.kind.replace("_", " ")}: {titleOf(c.data)}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {desk.drafts.length > 0 && (
          <div className="row">
            <div className="field grow">
              <label htmlFor="attach">Open drafts</label>
              <select id="attach" value={draftId} onChange={(e) => setDraftId(e.target.value)}>
                <option value="">Choose one</option>
                {desk.drafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.basis})
                  </option>
                ))}
              </select>
            </div>
            <Button variant="quiet" disabled={!draftId} onClick={async () => (await run({ type: "draft.attach", ...at, draftId })) && setDraftId("")}>
              Take in
            </Button>
          </div>
        )}
      </section>

      {(desk.communiques.length > 0 || pack.responses.length > 0) && (
        <section className="panel" aria-label="Replies to communiqués">
          <h3 className="editorial-heading">Replies to communiqués</h3>
          <ul className="records">
            {pack.responses.map((r) => (
              <li key={r.id} className="row">
                <span>
                  <b>{r.fromName}</b> answers “{desk.communiques.find((c) => c.id === r.documentId)?.title ?? "a withdrawn communiqué"}”
                  <span className="world-body block">{r.body}</span>
                </span>
                <Button variant="quiet" onClick={() => void run({ type: "response.remove", ...at, responseId: r.id })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <form
            className="panel"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run({ type: "response.add", ...at, ...reply })) setReply({ documentId: "", fromName: "", body: "" });
            }}
          >
            <div className="row">
              <div className="field grow">
                <label htmlFor="reply-to">Answering</label>
                <select
                  id="reply-to"
                  required
                  value={reply.documentId}
                  onChange={(e) => setReply({ ...reply, documentId: e.target.value, fromName: desk.communiques.find((c) => c.id === e.target.value)?.addressee ?? "" })}
                >
                  <option value="">Choose a communiqué</option>
                  {desk.communiques.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.from}: {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="reply-from">Reply as</label>
                <input id="reply-from" required maxLength={200} value={reply.fromName} onChange={(e) => setReply({ ...reply, fromName: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="reply-body">Reply, seen by the signatories only</label>
              <textarea id="reply-body" rows={3} required maxLength={20000} value={reply.body} onChange={(e) => setReply({ ...reply, body: e.target.value })} />
            </div>
            <div className="row">
              <Button type="submit" variant="quiet">
                Add reply
              </Button>
            </div>
          </form>
        </section>
      )}

      {check && (
        <section className="panel" aria-label="Checks">
          <h3 className="editorial-heading">Checks</h3>
          {check.errors.map((e) => (
            <Notice key={e}>{e}</Notice>
          ))}
          {check.warnings.length > 0 && (
            <ul className="m-0 pl-5">
              {check.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {!check.errors.length && !check.warnings.length && <p className="m-0">Nothing stands in the way.</p>}
        </section>
      )}

      <Reader pack={pack} desk={desk} />

      <div className="row">
        <Button
          variant="live"
          disabled={!check || check.errors.length > 0 || desk.status === "concluded"}
          onClick={() => confirmed(`Publish “${pack.title}” now? This cannot be undone.`, check!.warnings) && void run({ type: "package.publish", ...at, fingerprint: check!.fingerprint, acknowledged: check!.warnings })}
        >
          Publish package
        </Button>
        <Button variant="quiet" onClick={() => window.confirm("Discard this package? Drafts taken into it are released, not discarded.") && void run({ type: "package.discard", ...at })}>
          Discard package
        </Button>
      </div>
    </div>
  );
}

/** What one audience would newly receive, worked out by the server's own filter. */
function Reader({ pack, desk }: { pack: PackageView; desk: Desk }) {
  const [as, setAs] = useState("public");
  const [shown, setShown] = useState<{ key: string; preview: Preview } | null>(null);
  const [problem, setProblem] = useState("");
  const key = `${as}:${pack.validation?.fingerprint}`;
  const look = async () => {
    const response = await fetch(`${URL_}?${new URLSearchParams({ package: pack.id, as })}`, { cache: "no-store" }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (Preview & { error?: string }) | null;
    if (!response?.ok || !body) return setProblem(body?.error ?? "Not connected.");
    setProblem(body.problem ?? "");
    setShown({ key, preview: body });
  };
  const preview = shown?.key === key ? shown.preview : null;
  return (
    <section className="panel" aria-label="Preview">
      <h3 className="editorial-heading">Read it as</h3>
      <div className="row">
        <div className="field grow">
          <label htmlFor="preview-as">Audience</label>
          <select id="preview-as" value={as} onChange={(e) => setAs(e.target.value)}>
            <option value="public">Public and projector</option>
            {desk.delegations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
            <option value="board">The Board</option>
          </select>
        </div>
        <Button variant="quiet" onClick={look}>
          Preview
        </Button>
      </div>
      {problem && <Notice>{problem}</Notice>}
      {preview && !preview.problem && (
        <>
          {!preview.items.length && !preview.replies.length && !preview.withdrawn.length && <p className="m-0">This audience receives nothing new.</p>}
          <ul className="records">
            {preview.items.map((i) => (
              <li key={i.id}>
                <span>
                  <b>{i.title}</b> <span className="muted">({i.mark}, {i.kind.replace("_", " ")}{i.level === "full" ? "" : `, ${i.level}`})</span>
                </span>
                {(i.text ?? (typeof i.data?.body === "string" ? i.data.body : "")) && <span className="world-body">{i.text ?? String(i.data?.body)}</span>}
              </li>
            ))}
            {preview.replies.map((r, n) => (
              <li key={n}>
                <b>Reply from {r.fromName}</b>
                <span className="world-body">{r.body}</span>
              </li>
            ))}
            {preview.withdrawn.map((t) => (
              <li key={t}>No longer shown: {t}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
