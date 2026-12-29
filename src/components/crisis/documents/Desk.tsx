"use client";

/** A delegation's documents and foreign affairs. Drafts save themselves; nothing is sent without a confirmation. */
import { useCallback, useEffect, useState } from "react";
import { OUTCOMES, PROGRESS } from "@/lib/crisis/adjudication";
import { Autosaver, draftKey, type SaveState } from "@/lib/crisis/autosave";
import { ATTRIBUTIONS, MAX_FILES, TYPE_LABELS, type Content, type DelegateCommand, type DelegateDesk, type DocumentType, type DocumentView, type Named, type SharedReport } from "@/lib/crisis/documents";
import { DOCUMENT_TYPES } from "@/lib/crisis/types";
import { Dialog } from "../../Dialog";
import { Step } from "../../delegate/shared";
import { Button } from "../../ui";
import { Responses, RichView, Signatures, when } from "./parts";
import { RichEditor } from "./RichEditor";

const SAVE_MS = 1200;
const URL_ = "/api/delegate/crisis/documents";
const fileHref = (id: string) => `/api/delegate/crisis/attachments/${id}`;
const STATUS = { draft: "Draft", open: "Awaiting signatures", submitted: "Submitted", withdrawn: "Withdrawn", terminated: "Terminated" } as const;

type Sent = { ok: true; documentId?: string; desk: DelegateDesk } | { ok: false; error: string; status: number };
async function send(command: DelegateCommand): Promise<Sent> {
  const response = await fetch(URL_, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
  const body = (await response?.json().catch(() => null)) as { error?: string; documentId?: string; desk: DelegateDesk } | null;
  if (!response?.ok || !body) return { ok: false, error: body?.error ?? "Not connected. Nothing was sent.", status: response?.status ?? 0 };
  return { ok: true, documentId: body.documentId, desk: body.desk };
}

const RETRY_MS = 5000;

export const titleOf = (doc: DocumentView) => doc.versions.at(-1)!.title || "Untitled";

type Shared = { desk: DelegateDesk; onDesk: (desk: DelegateDesk) => void };
/** What each kind is for, in a line. */
const PURPOSE: Record<DocumentType, string> = {
  directive: "An action you want your government to take.",
  communique: "A message to another government or organisation.",
  press_release: "A public statement.",
  agreement: "A text that you and other delegations sign.",
};

export function NewDocument({ desk, onDesk, onCreated }: Shared & { onCreated: (documentId: string) => void }) {
  const [error, setError] = useState("");
  const create = async (documentType: DocumentType) => {
    const done = await send({ type: "create", documentType });
    if (!done.ok) return setError(done.error);
    setError("");
    onDesk(done.desk);
    onCreated(done.documentId!);
  };
  return (
    <section className="panel" aria-label="Start something new">
      <h2 className="editorial-heading">Start something new</h2>
      {error && <p role="alert">{error}</p>}
      <ul className="kinds">
        {DOCUMENT_TYPES.map((type) => (
          <li key={type} className="task">
            <p>
              <b>{TYPE_LABELS[type]}</b> · {desk.open[type] ? "Open" : "Closed: you can draft, not send"}
              <br />
              {PURPOSE[type]}
            </p>
            <Button variant={desk.open[type] ? "live" : "quiet"} onClick={() => void create(type)}>
              New {TYPE_LABELS[type].toLowerCase()}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type DocumentsProps = Shared & {
  chosen: string | null;
  onChoose: (id: string | null) => void;
  /** Documents with something the delegation has not read. */
  unread: ReadonlySet<string>;
  onShow: (recordId: string) => void;
  pickingPoint?: boolean;
  onPickPoint?: (cb: ((pt: [number, number]) => void) | null) => void;
};

export function Documents({ desk, onDesk, chosen, onChoose, unread, onShow, pickingPoint, onPickPoint }: DocumentsProps) {
  // Moves to redraw the editor from what the server holds.
  const [reloads, setReloads] = useState(0);
  const doc = desk.documents.find((d) => d.id === chosen);
  const places = doc?.versions.at(-1)!.locationIds.flatMap((id) => desk.places.find((p) => p.id === id) ?? []) ?? [];
  const outcomes = (id: string) => desk.outcomes.filter((o) => o.documentId === id);

  /** One document at a time: the list gives way to it. */
  if (doc)
    return (
      <section className="panel" aria-label="Documents">
        <Button variant="quiet" className="justify-self-start" onClick={() => onChoose(null)}>
          ← All your documents
        </Button>
        <div>
          <h2 className="editorial-heading">{titleOf(doc)}</h2>
          <p className="muted m-0">
            {TYPE_LABELS[doc.type]} · {STATUS[doc.status]}
            {!doc.mine && ` · from ${doc.author}`}
          </p>
        </div>
        {outcomes(doc.id).length > 0 && (
          <section className="panel card" aria-label="Outcome">
            <h3 className="editorial-heading">What the Board has told you</h3>
            {[...outcomes(doc.id)].reverse().map((o, i) => (
              <p key={o.id} className="m-0">
                <b>
                  {OUTCOMES[o.outcome]}, {PROGRESS[o.progress].toLowerCase()}
                </b>{" "}
                · version {o.version} · {when(o.at)}
                {i > 0 && " · earlier"}
                {o.message && <span className="world-body block">{o.message}</span>}
              </p>
            ))}
          </section>
        )}
        {places.length > 0 && (
          <div className="row">
            {places.map((p) => (
              <Button key={p.id} variant="quiet" onClick={() => onShow(p.id)}>
                {p.name} on the map
              </Button>
            ))}
          </div>
        )}
        {doc.mine && doc.status !== "withdrawn" && doc.status !== "terminated" ? (
          <Composer key={`${doc.id}:${reloads}`} doc={doc} desk={desk} onDesk={onDesk} onReload={() => setReloads((n) => n + 1)} pickingPoint={pickingPoint} onPickPoint={onPickPoint} />
        ) : (
          <Reader key={doc.id} doc={doc} desk={desk} onDesk={onDesk} />
        )}
      </section>
    );

  const signing = desk.documents.filter((d) => d.may.sign);
  const unsent = desk.documents.filter((d) => !d.may.sign && d.mine && (d.status === "draft" || d.status === "open"));
  const groups = [
    ["Needs your signature", signing],
    ["Not sent yet", unsent],
    ["Sent and closed", desk.documents.filter((d) => !signing.includes(d) && !unsent.includes(d))],
  ] as const;

  return (
    <>
      {desk.clarifications.length > 0 && <Questions desk={desk} onDesk={onDesk} />}
      <NewDocument desk={desk} onDesk={onDesk} onCreated={onChoose} />
      <section className="panel" aria-label="Documents">
        <h2 className="editorial-heading">Your documents</h2>
        {!desk.documents.length && <p className="muted m-0">No documents yet.</p>}
        {groups.map(
          ([heading, list]) =>
            list.length > 0 && (
              <section key={heading} aria-label={heading}>
                <h3 className="editorial-heading">{heading}</h3>
                <ul className="records">
                  {list.map((d) => {
                    const outcome = outcomes(d.id).at(-1);
                    return (
                      <li key={d.id} className="row">
                        <span>
                          {unread.has(d.id) && <span className="unread">New </span>}
                          <b>{titleOf(d)}</b> · {TYPE_LABELS[d.type]} · {STATUS[d.status]}
                          {!d.mine && ` · from ${d.author}`}
                          {outcome && ` · outcome: ${OUTCOMES[outcome.outcome]}`}
                          {tabStore()?.getItem(draftKey(desk.me, d.id)) && <b> · unsaved text on this device: open to save it</b>}
                        </span>
                        <Button variant="quiet" onClick={() => onChoose(d.id)}>
                          Open
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ),
        )}
      </section>
    </>
  );
}

function Confirm({ ask, onClose }: { ask: { heading: string; text: string; action: string; run: () => void } | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(ask)} onClose={onClose} label={ask?.heading ?? "Confirm"}>
      {ask && (
        <div className="panel">
          <h2 className="editorial-heading">{ask.heading}</h2>
          <p className="m-0">{ask.text}</p>
          <div className="row">
            <Button
              onClick={() => {
                onClose();
                ask.run();
              }}
            >
              {ask.action}
            </Button>
            <Button variant="quiet" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
type Ask = Parameters<typeof Confirm>[0]["ask"];

/** Tick boxes over a short list. */
function Several<T extends string | number>({ legend, options, value, onChange }: { legend: string; options: { id: T; name: string }[]; value: T[]; onChange: (next: T[]) => void }) {
  if (!options.length) return null;
  return (
    <details>
      <summary>
        {legend}
        {value.length > 0 && `: ${options.filter((o) => value.includes(o.id)).map((o) => o.name).join(", ")}`}
      </summary>
      <fieldset className="electorate">
        <legend className="sr-only">{legend}</legend>
        {options.map((o) => (
          <label key={o.id} className="block">
            <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((v) => v !== o.id))} /> {o.name}
          </label>
        ))}
      </fieldset>
    </details>
  );
}

function contentOf(doc: DocumentView): Content {
  const v = doc.versions.at(-1)!;
  const { title, body, attribution, pseudonym, partyIds, actorIds, addressee, locationIds, customPoints = [], attachmentIds } = v;
  return { title, body, attribution, pseudonym, partyIds, actorIds, addressee, locationIds, customPoints, attachmentIds };
}

const tabStore = () => {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
};

function Composer({ doc, desk, onDesk, onReload, pickingPoint, onPickPoint }: { doc: DocumentView; desk: DelegateDesk; onDesk: (desk: DelegateDesk) => void; onReload: () => void; pickingPoint?: boolean; onPickPoint?: (cb: ((pt: [number, number]) => void) | null) => void }) {
  const latest = doc.versions.at(-1)!;
  const [saver] = useState(
    () =>
      new Autosaver<Content>({
        key: draftKey(desk.me, doc.id),
        revision: doc.revision,
        saved: contentOf(doc),
        store: tabStore(),
        send: async (content, revision) => {
          const done = await send({ type: "save", documentId: doc.id, revision, content });
          if (!done.ok) return done;
          onDesk(done.desk);
          return { ok: true, revision: done.desk.documents.find((d) => d.id === doc.id)!.revision };
        },
      }),
  );
  const [content, setContent] = useState(() => saver.unsaved ?? contentOf(doc));
  const [save, setSave] = useState<SaveState>(() => saver.snapshot);
  const [retry, setRetry] = useState(0);
  const [failure, setError] = useState("");
  const [files, setFiles] = useState<Named[]>(latest.files);
  const [ask, setAsk] = useState<Ask>(null);
  const { state, conflict } = save;
  const error = failure || save.error;

  /** Someone else changed the document. Nothing is overwritten until the writer chooses. */
  const refetch = useCallback(async () => {
    const response = await fetch(URL_, { cache: "no-store" }).catch(() => null);
    if (response?.ok) onDesk((await response.json()) as DelegateDesk);
  }, [onDesk]);
  const flush = useCallback(async () => {
    const before = saver.snapshot.conflict;
    const done = await saver.flush();
    setSave(saver.snapshot);
    setRetry(saver.retries);
    if (!before && saver.snapshot.conflict) void refetch();
    return done;
  }, [saver, refetch]);

  useEffect(() => {
    if (!saver.unsaved) return;
    const timer = window.setTimeout(flush, SAVE_MS);
    return () => window.clearTimeout(timer);
  }, [content, flush, saver]);
  useEffect(() => {
    if (!retry) return;
    const timer = window.setTimeout(flush, RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [retry, flush]);
  // Saved elsewhere while nothing is waiting here: show the newer text.
  useEffect(() => {
    if (doc.revision > saver.current && !saver.busy) onReload();
  }, [doc.revision, onReload, saver]);
  // Closing the editor, the page or the connection keeps what was typed.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => saver.busy && e.preventDefault();
    const online = () => void flush();
    window.addEventListener("beforeunload", warn);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("online", online);
      void saver.flush();
    };
  }, [saver, flush]);

  const keepMine = async () => {
    await saver.keepMine(doc.revision);
    setSave(saver.snapshot);
    setRetry(saver.retries);
  };
  const takeTheirs = () => {
    saver.discard();
    onReload();
  };

  const change = (part: Partial<Content>) => {
    const next = { ...(saver.unsaved ?? content), ...part };
    saver.change(next);
    setSave(saver.snapshot);
    setContent(next);
  };

  const act = async (type: "open" | "submit" | "withdraw") => {
    if (type !== "withdraw" && !(await flush())) return;
    const done = await send({ type, documentId: doc.id, revision: saver.current });
    if (!done.ok) {
      if (done.status !== 409) return setError(done.error);
      saver.clash();
      setSave(saver.snapshot);
      return void refetch();
    }
    setError("");
    saver.advance(done.desk.documents.find((d) => d.id === doc.id)?.revision ?? saver.current);
    onDesk(done.desk);
  };

  const upload = async (file: File) => {
    const form = new FormData();
    form.set("file", file);
    const response = await fetch("/api/delegate/crisis/files", { method: "POST", body: form }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (Named & { error?: string }) | null;
    if (!response?.ok || !body) return setError(body?.error ?? "Not connected. The file was not sent.");
    setFiles((f) => [...f, body]);
    change({ attachmentIds: [...content.attachmentIds, body.id] });
  };

  const agreement = doc.type === "agreement";
  const joint = content.partyIds.length > 0;
  // The fixed version on record is the one on screen only while nothing has been typed since.
  const fixed = state === "saved" && latest.sealed;
  const submittedThis = fixed && doc.submittedVersion === latest.number;
  const open = desk.open[doc.type];

  const kind = TYPE_LABELS[doc.type].toLowerCase();
  /** Where this document stands, and so what happens next. */
  const next = !open
    ? `The Board has not opened the ${kind} channel. Your draft is saved; send it once it opens.`
    : submittedThis
      ? `Sent. The Board has version ${latest.number}. Its reply will appear here.`
      : agreement && !joint
        ? "Choose the other parties in step 2 first."
        : joint && !fixed
          ? "First every delegation you named has to sign. Ask them here."
          : joint && !latest.complete
            ? "Waiting for the signatures. Nothing more to do until they answer."
            : agreement
              ? "Every party has signed."
              : "Ready to send. Press Submit.";

  return (
    <div className="panel">
      <p className="muted m-0" role="status">
        {state === "saved" ? "Saved" : state === "saving" ? "Saving" : "Not saved yet"}
      </p>
      {conflict && (
        <div className="notice" role="alert">
          <p className="m-0">This document was changed somewhere else, such as another tab or device. What you typed here is still here and has not been saved.</p>
          <div className="row">
            <Button onClick={keepMine}>Save my text over it</Button>
            <Button variant="quiet" onClick={takeTheirs}>
              Discard mine and load the other
            </Button>
          </div>
        </div>
      )}
      {doc.submittedVersion !== null && !submittedThis && <p className="m-0">Version {doc.submittedVersion} stays on record. Your changes make a new version.</p>}
      {fixed && joint && !submittedThis && <p className="m-0">Changing the text now cancels the signatures already given.</p>}
      <Step n={1} title="Write it">
        <div className="field">
          <label htmlFor={`t-${doc.id}`}>Title</label>
          <input id={`t-${doc.id}`} value={content.title} maxLength={200} onChange={(e) => change({ title: e.target.value })} />
        </div>
        <RichEditor initial={content.body} onChange={(body) => change({ body })} />
      </Step>
      <Step n={2} title={agreement ? "Who it is with" : "Add details (optional)"}>
      {doc.type === "press_release" && (
        <div className="row">
          <div className="field">
            <label htmlFor={`a-${doc.id}`}>Publish as</label>
            <select id={`a-${doc.id}`} value={content.attribution} onChange={(e) => change({ attribution: e.target.value as Content["attribution"] })}>
              {ATTRIBUTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          {content.attribution === "pseudonymous" && (
            <div className="field grow">
              <label htmlFor={`p-${doc.id}`}>Pseudonym</label>
              <input id={`p-${doc.id}`} value={content.pseudonym} maxLength={80} onChange={(e) => change({ pseudonym: e.target.value })} />
            </div>
          )}
        </div>
      )}
      {content.attribution !== "attributed" && <p className="muted m-0">The Board always knows who wrote it. Words, places or files can still give you away: check them.</p>}
      {doc.type === "communique" && (
        <>
          <Several legend="Addressed to" options={desk.actors} value={content.actorIds} onChange={(actorIds) => change({ actorIds })} />
          <div className="field">
            <label htmlFor={`to-${doc.id}`}>Or to someone not in the directory</label>
            <input id={`to-${doc.id}`} value={content.addressee} maxLength={200} onChange={(e) => change({ addressee: e.target.value })} />
          </div>
        </>
      )}
      <Several legend={agreement ? "Other parties" : "Joint signatories (optional)"} options={desk.delegations} value={content.partyIds} onChange={(partyIds) => change({ partyIds })} />
      <Several legend="Places on the map" options={desk.places} value={content.locationIds} onChange={(locationIds) => change({ locationIds })} />
      <div className="panel">
        <div className="row">
          {onPickPoint && (content.customPoints?.length ?? 0) < 10 && (
            <Button
              variant={pickingPoint ? "live" : "quiet"}
              onClick={() =>
                onPickPoint(
                  pickingPoint
                    ? null
                    : ([lng, lat]) => {
                        const rounded: [number, number] = [Number(lng.toFixed(4)), Number(lat.toFixed(4))];
                        change({ customPoints: [...(content.customPoints ?? []), { label: "", coordinates: rounded }] });
                      },
                )
              }
            >
              {pickingPoint ? "Click anywhere on the map (Cancel)" : "Pick custom point on map"}
            </Button>
          )}
        </div>
        {(content.customPoints?.length ?? 0) > 0 && (
          <ul className="records">
            {content.customPoints!.map((pt, idx) => (
              <li key={idx} className="row">
                <span className="text-sm">
                  {pt.coordinates[1].toFixed(3)}°, {pt.coordinates[0].toFixed(3)}°
                </span>
                <input
                  aria-label={`Custom point ${idx + 1} label`}
                  placeholder="Optional label (e.g. Landing zone)"
                  value={pt.label}
                  maxLength={80}
                  onChange={(e) => {
                    const next = content.customPoints!.map((p, i) => (i === idx ? { ...p, label: e.target.value } : p));
                    change({ customPoints: next });
                  }}
                />
                <Button variant="quiet" onClick={() => change({ customPoints: content.customPoints!.filter((_, i) => i !== idx) })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <ul className="m-0 pl-5">
          {content.attachmentIds.map((id) => (
            <li key={id}>
              <a href={fileHref(id)}>{files.find((f) => f.id === id)?.name ?? "Attachment"}</a>{" "}
              <Button variant="quiet" onClick={() => change({ attachmentIds: content.attachmentIds.filter((x) => x !== id) })}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        {content.attachmentIds.length < MAX_FILES && (
          <label>
            Attach a PDF, PNG or JPEG{" "}
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      </Step>
      <Step n={3} title="Send it">
      {error && <p role="alert">{error}</p>}
      {fixed && <Signatures version={latest} />}
      <p className={submittedThis ? "notice m-0" : "m-0"} role="status">{next}</p>
      <div className="row">
        {joint && !submittedThis && !fixed && (
          <Button
            disabled={!open}
            onClick={() =>
              setAsk({
                heading: agreement ? "Open for signature" : "Ask for confirmation",
                text: agreement
                  ? "This signs the text for your delegation and asks each party to sign. The Board can read it from now."
                  : "This records your delegation's consent to this text and asks each joint signatory to confirm it.",
                action: agreement ? "Sign and open" : "Send for confirmation",
                run: () => void act("open"),
              })
            }
          >
            {agreement ? "Open for signature" : "Ask joint signatories"}
          </Button>
        )}
        {!agreement && !submittedThis && (!joint || (fixed && latest.complete)) && (
          <Button
            variant="live"
            disabled={!open}
            onClick={() =>
              setAsk({
                heading: `Submit this ${TYPE_LABELS[doc.type].toLowerCase()}`,
                text: "The submitted text is kept exactly as it is. You may submit a revised version while the channel is open.",
                action: "Submit to the Board",
                run: () => void act("submit"),
              })
            }
          >
            Submit
          </Button>
        )}
      </div>
      </Step>
      <div className="row">
        <Button variant="quiet" onClick={() => setAsk({ heading: "Withdraw this document", text: "It cannot be reopened. The record of it is kept.", action: "Withdraw", run: () => void act("withdraw") })}>
          Withdraw
        </Button>
      </div>
      {doc.may.revoke && <Consent doc={doc} onDesk={onDesk} />}
      <Responses responses={doc.responses} />
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}

/** Sign, decline or withdraw consent, always to one numbered version. */
function Consent({ doc, onDesk }: { doc: DocumentView; onDesk: (desk: DelegateDesk) => void }) {
  const [ask, setAsk] = useState<Ask>(null);
  const [error, setError] = useState("");
  const shown = doc.versions.at(-1)!;
  const fixed = doc.versions.filter((v) => v.sealed).at(-1)!;
  const run = async (command: DelegateCommand) => {
    const done = await send(command);
    if (!done.ok) return setError(done.error);
    setError("");
    onDesk(done.desk);
  };
  return (
    <>
      <div className="row">
        {doc.may.sign && (
          <Button
            onClick={() =>
              setAsk({
                heading: `Sign version ${shown.number}`,
                text: `Your delegation consents to “${shown.title}” exactly as shown. The record is kept even if you later withdraw.`,
                action: "Sign for my delegation",
                run: () => void run({ type: "sign", documentId: doc.id, version: shown.number, hash: shown.hash }),
              })
            }
          >
            Sign
          </Button>
        )}
        {doc.may.decline && (
          <Button variant="quiet" onClick={() => void run({ type: "decline", documentId: doc.id, version: shown.number })}>
            Decline
          </Button>
        )}
        {doc.may.revoke && (
          <Button
            variant="quiet"
            onClick={() =>
              setAsk({
                heading: `Withdraw consent to version ${fixed.number}`,
                text: "This is recorded and cannot be undone for this version.",
                action: "Withdraw our signature",
                run: () => void run({ type: "revoke", documentId: doc.id, version: fixed.number }),
              })
            }
          >
            Withdraw our signature
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}

function Reader({ doc, desk, onDesk }: { doc: DocumentView; desk: DelegateDesk; onDesk: (desk: DelegateDesk) => void }) {
  const shown = doc.versions.at(-1)!;
  const names = (ids: string[], list: Named[]) => ids.flatMap((id) => list.find((x) => x.id === id)?.name ?? []);
  const to = [...names(shown.actorIds, desk.actors), shown.addressee].filter(Boolean).join(", ");
  return (
    <article className="panel card">
      <h3 className="editorial-heading">{shown.title || "Untitled"}</h3>
      <p className="muted m-0">
        {TYPE_LABELS[doc.type]} from {doc.author} · version {shown.number}, {when(shown.savedAt)} · {STATUS[doc.status]}
        {shown.attribution !== "attributed" && ` · to be published ${shown.attribution === "pseudonymous" ? `as “${shown.pseudonym}”` : "anonymously"}`}
        {to && ` · to ${to}`}
      </p>
      <RichView value={shown.body} />
      {shown.files.map((f) => (
        <a key={f.id} href={fileHref(f.id)}>
          {f.name}
        </a>
      ))}
      <Signatures version={shown} />
      {doc.events
        .filter((e) => e.type === "terminated")
        .map((e) => (
          <p key={e.at} className="m-0">
            Terminated {when(e.at)}: {e.reason}
          </p>
        ))}
      <Consent doc={doc} onDesk={onDesk} />
      <Responses responses={doc.responses} />
    </article>
  );
}

export function SharedList({ reports, line, empty }: { reports: SharedReport[]; line: (r: SharedReport) => string; empty: string }) {
  if (!reports.length) return <p className="muted m-0">{empty}</p>;
  return (
    <ul className="records">
      {reports.map((r) => (
        <li key={r.id}>
          <b>{r.title}</b>
          <span className="muted">
            {line(r)} · {when(r.at)}
          </span>
          {typeof r.data.body === "string" && (
            <details>
              <summary>Read it as it stood then</summary>
              <p className="muted m-0">Source: {String(r.data.source ?? "not stated")} · confidence {String(r.data.confidence ?? "not stated")} · {String(r.data.verification ?? "")}</p>
              <p className="world-body m-0">{r.data.body}</p>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Questions the Board has put about this delegation's own submissions. Each is answered once. */
function Questions({ desk, onDesk }: { desk: DelegateDesk; onDesk: (desk: DelegateDesk) => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  return (
    <section className="panel" aria-label="Questions from the Board">
      <h2 className="editorial-heading">Questions from the Board</h2>
      <p className="muted m-0">Only your delegation and the Board see these.</p>
      {error && <p role="alert">{error}</p>}
      <ul className="records">
        {desk.clarifications.map((c) => (
          <li key={c.id}>
            <span>
              <b>{c.title || "Your document"}</b> · {when(c.askedAt)}
            </span>
            <span className="world-body">{c.question}</span>
            {c.answer ? (
              <span className="world-body muted">Your reply: {c.answer}</span>
            ) : (
              <form
                className="panel"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const done = await send({ type: "clarify", clarificationId: c.id, answer: answers[c.id] ?? "" });
                  if (!done.ok) return setError(done.error);
                  setError("");
                  onDesk(done.desk);
                }}
              >
                <div className="field">
                  <label htmlFor={`q-${c.id}`}>Your reply (sent once)</label>
                  <textarea id={`q-${c.id}`} rows={4} value={answers[c.id] ?? ""} required maxLength={20000} onChange={(e) => setAnswers({ ...answers, [c.id]: e.target.value })} />
                </div>
                <div className="row">
                  <Button type="submit">Send reply</Button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ForeignAffairs({ desk, onDesk, onOpen }: Shared & { onOpen: (documentId: string) => void }) {
  const [report, setReport] = useState("");
  const [to, setTo] = useState<number[]>([]);
  const [ask, setAsk] = useState<Ask>(null);
  const [error, setError] = useState("");
  const share = async () => {
    const done = await send({ type: "share", reportId: report, delegationIds: to });
    if (!done.ok) return setError(done.error);
    setError("");
    setReport("");
    setTo([]);
    onDesk(done.desk);
  };
  const joint = desk.documents.filter((d) => d.type === "agreement" || d.versions.at(-1)!.partyIds.length > 0);
  return (
    <section className="panel" aria-label="Foreign Affairs">
      <h2 className="editorial-heading">Foreign Affairs</h2>
      <p className="muted m-0">Negotiate in the room. Start an agreement under Write. It and any joint document appear here to be followed and signed.</p>
      <h3 className="editorial-heading">Agreements and joint submissions</h3>
      {!joint.length && <p className="muted m-0">None yet.</p>}
      <ul className="records">
        {joint.map((d) => (
          <li key={d.id} className="row">
            <span>
              <b>{titleOf(d)}</b> · {TYPE_LABELS[d.type]} · {STATUS[d.status]}
              {d.may.sign ? " · your signature is asked" : ` · ${d.versions.at(-1)!.signatures.filter((x) => !x.withdrawn).length} signed`}
            </span>
            <Button variant="quiet" onClick={() => onOpen(d.id)}>
              Open
            </Button>
          </li>
        ))}
      </ul>
      {desk.actors.length > 0 && <p className="m-0">Communiqués may be addressed to: {desk.actors.map((a) => a.name).join(", ")}.</p>}
      <h3 className="editorial-heading">Share intelligence</h3>
      {!desk.open.intelligence_sharing ? (
        <p className="muted m-0">The Board has intelligence sharing closed.</p>
      ) : (
        <>
          <div className="field">
            <label htmlFor="share-report">Report</label>
            <select id="share-report" value={report} onChange={(e) => setReport(e.target.value)}>
              <option value="">Choose a report you hold</option>
              {desk.reports.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <Several legend="With" options={desk.delegations} value={to} onChange={setTo} />
          <div className="row">
            <Button
              disabled={!report || !to.length}
              onClick={() => setAsk({ heading: "Share this report", text: "They receive a copy of it as it stands now, and it cannot be recalled.", action: "Share", run: () => void share() })}
            >
              Share
            </Button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <h3 className="editorial-heading">Received</h3>
      <SharedList reports={desk.received} line={(r) => `From ${r.from}`} empty="Nothing has been shared with you." />
      <h3 className="editorial-heading">Shared by you</h3>
      <SharedList reports={desk.shared} line={(r) => `To ${r.to}`} empty="You have shared nothing." />
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </section>
  );
}
