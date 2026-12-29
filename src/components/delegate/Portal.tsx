"use client";

/**
 * The delegate's screen. One task at a time, chosen by the part of the address
 * after "#", which never reaches the server. The server is asked again every few
 * seconds; the public listener allows no sockets.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { forgetDrafts } from "@/lib/crisis/autosave";
import type { PortalState, ResolutionView } from "@/lib/portal";
import { Button, Paper } from "../ui";
import { AmendmentForm } from "./AmendmentForm";
import { AmendPicker } from "./AmendPicker";
import { Ballot } from "./Ballot";
import { DelegateHeader } from "./DelegateHeader";
import { Resolution } from "./Resolution";
import { Deadline } from "./shared";
import { Upload } from "./Upload";

const POLL_MS = 8000;

const subscribe = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};
const useHash = () => useSyncExternalStore(subscribe, () => location.hash.slice(1), () => "");

/** The resolution the address asks for. Amending, with only one open there is nothing to choose between. */
function documentFor(view: string | undefined, id: string | undefined, resolutions: PortalState["resolutions"]): number | null {
  if (view !== "resolution" && view !== "amend") return null;
  if (Number(id)) return Number(id);
  const open = view === "amend" ? resolutions.filter((r) => r.submission.open) : [];
  return open.length === 1 ? open[0]!.id : null;
}

export function Portal({ initial, crisis }: { initial: PortalState; crisis: boolean }) {
  const [state, setState] = useState(initial);
  const [doc, setDoc] = useState<ResolutionView | null>(null);
  const [offset, setOffset] = useState(0);
  const [stale, setStale] = useState(false);
  /** A resolution the server has just refused. */
  const [unavailable, setUnavailable] = useState<number | null>(null);
  /** The resolution an amendment has just been sent on. */
  const [sentOn, setSentOn] = useState<number | null>(null);
  const hash = useHash();
  const [view, id, clauseId] = hash.split("/");
  /** What can be amended now. With only one, there is nothing to choose between. */
  const amendable = state.resolutions.filter((r) => r.submission.open);
  const documentId = documentFor(view, id, state.resolutions);

  const refresh = useCallback(async () => {
    const get = async (url: string) => {
      const response = await fetch(url, { cache: "no-store" }).catch(() => null);
      // Signed out, revoked or regenerated: show the sign-in page.
      if (response?.status === 401) location.replace("/delegate");
      return response;
    };
    const next = await get("/api/delegate/state");
    if (!next?.ok) return setStale(true);
    const body = (await next.json()) as PortalState;
    setOffset(body.now - Date.now());
    setState(body);
    setStale(false);
    if (documentId) {
      const response = await get(`/api/delegate/resolutions/${documentId}`);
      // Withdrawn or closed: drop what was on the screen.
      if (response) {
        setDoc(response.ok ? ((await response.json()) as ResolutionView) : null);
        setUnavailable(response.status === 403 || response.status === 404 ? documentId : null);
      }
    }
  }, [documentId]);

  useEffect(() => {
    const now = () => document.visibilityState === "visible" && void refresh();
    const first = window.setTimeout(now, 0);
    const every = window.setInterval(now, POLL_MS);
    document.addEventListener("visibilitychange", now);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      document.removeEventListener("visibilitychange", now);
    };
  }, [refresh]);

  const open = doc && doc.id === documentId ? doc : null;
  const tab = view === "" ? "home" : view === "submit" ? "draft" : view === "amend" ? "amend" : "read";
  const latest = state.receipts.at(-1);
  const sent = state.resolutions.reduce((n, r) => n + r.mine, 0);
  const back =
    view === "amend" && clauseId
      ? (["Choose another clause", `#amend/${documentId}`] as const)
      : view === "amend" && id && amendable.length !== 1
        ? (["All resolutions", "#amend"] as const)
        : view === "resolution"
          ? (["All resolutions", "#library"] as const)
          : null;
  const resolutions = (list: PortalState["resolutions"], to: "resolution" | "amend") =>
    list.map((r) => (
      <Paper key={r.id} stock="blue" title={r.reference} aside={`Agenda ${r.agenda}`}>
        <a className="paper-link" href={`#${to}/${r.id}`}>
          {r.title}
        </a>
        <p className="m-0 text-sm">
          <Deadline window={r.window} offset={offset} />
          {r.mine > 0 && ` · You have sent ${r.mine}`}
        </p>
      </Paper>
    ));

  return (
    <div className="portal" data-reading={documentId ? "" : undefined}>
      <DelegateHeader name={state.delegation.name} fullName={state.delegation.fullName} side="committee" crisis={crisis} />
      <dl className="strip">
        <div>
          <dt>Internet</dt>
          <dd>{state.internet}</dd>
        </div>
        {state.open && (
          <div>
            <dt>Drafts</dt>
            <dd>{state.upload.open ? "Open" : "Closed"}</dd>
          </div>
        )}
        {state.open && (
          <div>
            <dt>Amendments</dt>
            <dd>{amendable.length ? "Open" : "Closed"}</dd>
          </div>
        )}
        {state.open && state.ballot && (
          <div data-live>
            <dt>Ballot</dt>
            <dd>On this page</dd>
          </div>
        )}
      </dl>
      {stale && (
        <p className="notice live" role="alert">
          The server cannot be reached. What you see may be out of date.
        </p>
      )}
      {state.open && state.ballot && <Ballot key={state.ballot.voteId} ballot={state.ballot} onCast={() => void refresh()} />}
      {back && (
        <nav aria-label="Back">
          <a href={back[1]}>← {back[0]}</a>
        </nav>
      )}
      {view === "amend" && !clauseId && sentOn !== null && sentOn === documentId && (
        <p className="notice" role="status">
          Sent. Your amendment has reached the Board. It is listed below under Your amendments.
        </p>
      )}

      {!state.open ? (
        <div className="grid gap-2">
          <h1 className="editorial-heading">The portal is closed</h1>
          <p className="muted m-0">The Executive Board will open it. This page updates by itself.</p>
        </div>
      ) : view === "submit" ? (
        <Upload state={state} onSent={() => void refresh()} />
      ) : documentId && unavailable === documentId ? (
        <p role="status">That resolution is not available. It may have been withdrawn.</p>
      ) : view === "resolution" ? (
        open ? <Resolution doc={open} offset={offset} /> : <p role="status">Opening the resolution.</p>
      ) : view === "amend" && documentId ? (
        !open ? (
          <p role="status">Opening the resolution.</p>
        ) : clauseId ? (
          <AmendmentForm
            key={clauseId}
            doc={open}
            clauseId={clauseId}
            onSent={() => {
              setSentOn(open.id);
              location.hash = `amend/${open.id}`;
              window.scrollTo(0, 0);
              void refresh();
            }}
          />
        ) : (
          <AmendPicker doc={open} offset={offset} />
        )
      ) : view === "amend" ? (
        <section aria-label="Amend" className="cards grid gap-3">
          <h1 className="editorial-heading">Propose an amendment</h1>
          <p className="m-0">{amendable.length ? "Which resolution do you want to change?" : "No resolution is open for amendments now."}</p>
          {resolutions(amendable, "amend")}
          {sent > 0 && resolutions(state.resolutions.filter((r) => r.mine > 0 && !r.submission.open), "amend")}
        </section>
      ) : view === "library" ? (
        <section aria-label="Resolutions" className="cards grid gap-3">
          <h1 className="editorial-heading">Verified resolutions</h1>
          {state.resolutions.length === 0 && <p className="muted m-0">None yet.</p>}
          {resolutions(state.resolutions, "resolution")}
        </section>
      ) : (
        <>
          <h1 className="editorial-heading">What do you want to do?</h1>
          <div className="portal-home-grid">
            <section aria-label="Draft resolutions" className="task">
              <h2 className="editorial-heading">Send a draft resolution</h2>
              <p>{state.upload.open ? "A new resolution, as a PDF. Open now." : state.upload.reason}</p>
              {latest && (
                <p className="text-sm">
                  Your latest, {latest.reference}: <b>{latest.status}</b>
                </p>
              )}
              <a className={`btn ${state.upload.open ? "live" : "quiet"}`} href="#submit">
                {state.upload.open ? "Submit a draft" : "See your drafts"}
              </a>
            </section>
            <section aria-label="Amendments" className="task">
              <h2 className="editorial-heading">Amend a resolution</h2>
              <p>
                {amendable.length
                  ? `Change one clause of a resolution before the committee. Open for ${amendable.map((r) => r.reference).join(", ")}.`
                  : "No resolution is open for amendments now."}
              </p>
              {sent > 0 && <p className="text-sm">You have sent {sent}.</p>}
              {(amendable.length > 0 || sent > 0) && (
                <a className={`btn ${amendable.length ? "live" : "quiet"}`} href="#amend">
                  {amendable.length ? "Propose an amendment" : "See your amendments"}
                </a>
              )}
            </section>
          </div>
          <section aria-label="Voting and chits" className="grid gap-1">
            <p className="m-0">
              <b>Voting.</b> {state.ballot ? "Your ballot is at the top of this page." : "No ballot is open to you here. Otherwise vote in the room."}
            </p>
            <p className="m-0">
              <b>Chits.</b> {state.chitsOpen ? "Chits through the portal are not built yet. Pass a paper chit." : "Chits are not being taken here."}
            </p>
          </section>
        </>
      )}

      <form method="post" action="/api/delegate/sign-out" onSubmit={() => forgetDrafts(window.sessionStorage)}>
        <Button type="submit" variant="quiet">
          Sign out
        </Button>
      </form>

      {state.open && (
        <nav className="tabbar" aria-label="Portal">
          {(
            [
              ["home", "Home", "#"],
              ["draft", "Draft", "#submit"],
              ["amend", "Amend", "#amend"],
              ["read", "Read", "#library"],
            ] as const
          ).map(([key, label, href]) => (
            <a key={key} href={href} aria-current={tab === key ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}
