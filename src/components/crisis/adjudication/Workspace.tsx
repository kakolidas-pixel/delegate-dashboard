"use client";

/** The collation desk: what has come in, how it is filed and what has been decided. */
import { useCallback, useEffect, useRef, useState } from "react";
import { ADJUDICABLE, OUTCOMES } from "@/lib/crisis/adjudication";
import { TYPE_LABELS } from "@/lib/crisis/documents";
import { Button, Heading, Notice } from "../../ui";
import type { Ask } from "./Assist";
import { Pencil } from "./Assist";
import { CaseFile, titleFor, type Desk, type Run } from "./CaseFile";

const URL_ = "/api/eb/crisis/adjudication";
const POLL_MS = 4000;
const STATES = { all: "Everything", unfiled: "Not yet filed", open: "Filed, undecided", decided: "Decided", asked: "Awaiting clarification" } as const;

export function Workspace({ initial, opened = null }: { initial: Desk; opened?: string | null }) {
  const [desk, setDesk] = useState(initial);
  const [caseId, setCaseId] = useState<string | null>(opened);
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [filter, setFilter] = useState({ type: "", author: "", state: "all" as keyof typeof STATES, assignee: "", text: "" });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [lost, setLost] = useState(false);
  const editing = useRef(false);
  const onEditing = useCallback((value: boolean) => void (editing.current = value), []);

  const address = useCallback(() => {
    const query = new URLSearchParams({ ...(caseId && { case: caseId }), ...(editing.current && { editing: "1" }) });
    return `${URL_}?${query}`;
  }, [caseId]);
  const refresh = useCallback(async () => {
    const response = await fetch(address(), { cache: "no-store" }).catch(() => null);
    setLost(!response?.ok);
    if (response?.ok) setDesk((await response.json()) as Desk);
  }, [address]);
  useEffect(() => {
    const first = window.setTimeout(refresh, 0);
    const every = window.setInterval(() => document.visibilityState === "visible" && void refresh(), POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [refresh]);

  const run: Run = async (command) => {
    const response = await fetch(URL_, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (Desk & { error?: string; caseId?: string; draftId?: string }) | null;
    if (!response?.ok || !body) {
      setError(body?.error ?? "Not connected. Nothing may have been done.");
      await refresh();
      return null;
    }
    setError("");
    setDesk(body);
    if (command.type === "case.create" && body.caseId) setCaseId(body.caseId);
    return body;
  };

  const ask: Ask = async (task, target = {}) => {
    const response = await fetch("/api/eb/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "analyse.crisis", task, ...target }) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { message?: string; error?: string } | null;
    setMessage(body?.error ?? body?.message ?? "The server did not answer. Adjudication is not affected.");
    await refresh();
  };

  const stateOf = (s: Desk["submissions"][number]) => {
    if (s.clarifications.some((c) => !c.answer && !c.cancelled)) return "asked";
    if (!s.caseId) return "unfiled";
    return desk.cases.find((c) => c.id === s.caseId)?.decision ? "decided" : "open";
  };
  const shown = desk.submissions.filter(
    (s) =>
      (!filter.type || s.view.type === filter.type) &&
      (!filter.author || s.view.authorId === Number(filter.author)) &&
      (filter.state === "all" || stateOf(s) === filter.state) &&
      (!filter.assignee || desk.cases.find((c) => c.id === s.caseId)?.assigneeId === Number(filter.assignee)) &&
      (!filter.text || titleFor(desk, s.view.id).toLocaleLowerCase("en").includes(filter.text.toLocaleLowerCase("en"))),
  );
  const file = desk.cases.find((c) => c.id === caseId);
  const chosen = picked.filter((id) => desk.submissions.some((s) => s.view.id === id && !s.caseId));
  const set = (part: Partial<typeof filter>) => setFilter((f) => ({ ...f, ...part }));
  const select = (label: string, id: string, value: string, onChange: (value: string) => void, options: (readonly [string, string])[]) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <>
      <Heading title="Collation and Adjudication" standfirst="Group what has come in, record conflicts and dependencies, decide, and draft what follows. Nothing is published until a chair publishes it." />
      {!desk.instanceId && <p>No crisis has been activated.</p>}
      {desk.rehearsal && <p className="muted">Rehearsal: delegations see nothing of it.</p>}
      {error && <Notice>{error}</Notice>}
      {lost && <Notice>Not connected. What is shown may be out of date.</Notice>}
      <p role="status" className="muted">
        {message}
      </p>
      <div className="adjudication">
        <div className="panel">
          <section className="panel" aria-label="Submissions">
            <h2 className="editorial-heading">Submissions</h2>
            <div className="row">
              {select("Type", "f-type", filter.type, (v) => set({ type: v }), [["", "All"], ...ADJUDICABLE.map((t) => [t, TYPE_LABELS[t]] as const)])}
              {select("From", "f-author", filter.author, (v) => set({ author: v }), [["", "Any delegation"], ...desk.delegations.map((d) => [String(d.id), d.name] as const)])}
              {select("Stage", "f-state", filter.state, (v) => set({ state: v as keyof typeof STATES }), Object.entries(STATES))}
              {select("Assigned to", "f-assignee", filter.assignee, (v) => set({ assignee: v }), [["", "Anyone"], ...desk.board.map((m) => [String(m.id), m.name] as const)])}
              <div className="field grow">
                <label htmlFor="f-text">Title contains</label>
                <input id="f-text" value={filter.text} onChange={(e) => set({ text: e.target.value })} />
              </div>
            </div>
            {!shown.length && <p className="muted m-0">Nothing to show.</p>}
            <ul className="records">
              {shown.map((s) => (
                <li key={s.view.id}>
                  <label className="check">
                    {!s.caseId && <input type="checkbox" checked={picked.includes(s.view.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.view.id] : picked.filter((x) => x !== s.view.id))} />}
                    <span>
                      <b>{titleFor(desk, s.view.id)}</b>
                      <span className="muted block">
                        {TYPE_LABELS[s.view.type]} · {s.view.author} · {STATES[stateOf(s)].toLowerCase()}
                        {s.view.status === "withdrawn" && " · withdrawn"}
                        {s.links.some((l) => l.relation === "conflicts") && " · conflict recorded"}
                      </span>
                    </span>
                  </label>
                  {s.caseId && (
                    <Button variant="quiet" onClick={() => setCaseId(s.caseId)}>
                      Open its file
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {chosen.length > 0 && (
              <form
                className="row"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const done = file
                    ? await run({ type: "case.add", caseId: file.id, expectedRevision: file.revision, documentIds: chosen })
                    : await run({ type: "case.create", title: title || titleFor(desk, chosen[0]!), documentIds: chosen });
                  if (done) {
                    setPicked([]);
                    setTitle("");
                  }
                }}
              >
                {!file && (
                  <div className="field grow">
                    <label htmlFor="new-file">File title (optional)</label>
                    <input id="new-file" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
                  </div>
                )}
                <Button type="submit">{file ? `Add ${chosen.length} to the open file` : `Open a file with ${chosen.length}`}</Button>
              </form>
            )}
            {desk.ai.features.crisis_grouping && (
              <>
                <Button variant="quiet" disabled={desk.ai.suspended} onClick={() => ask("crisis_grouping")}>
                  Suggest groups among the unfiled
                </Button>
                <Pencil answer={desk.ai.grouping}>
                  {(r) => (
                    <ul className="m-0 pl-5">
                      {r.groups.map((g, i) => (
                        <li key={i}>
                          {g.members.map((n) => `“${titleFor(desk, desk.ai.grouping!.refs[n]!)}”`).join(", ")}: {g.reason}{" "}
                          <Button variant="quiet" onClick={() => setPicked(g.members.map((n) => desk.ai.grouping!.refs[n]!))}>
                            Select these
                          </Button>
                        </li>
                      ))}
                      {!r.groups.length && <li>No group suggested.</li>}
                    </ul>
                  )}
                </Pencil>
              </>
            )}
          </section>
          <section className="panel" aria-label="Files">
            <h2 className="editorial-heading">Files</h2>
            {!desk.cases.length && <p className="muted m-0">None yet.</p>}
            <ul className="records">
              {desk.cases.map((c) => (
                <li key={c.id}>
                  <button type="button" className="adjudication-file" aria-current={c.id === caseId ? "true" : undefined} onClick={() => setCaseId(c.id)}>
                    <b>{c.title}</b>
                    <span className="muted">
                      {c.documents.length} submissions · {c.decision ? OUTCOMES[c.decision.outcome] : "undecided"}
                      {c.assigneeId !== null && ` · ${desk.board.find((m) => m.id === c.assigneeId)?.name ?? ""}`}
                      {desk.present.filter((p) => p.caseId === c.id && p.memberId !== desk.me).map((p) => ` · ${p.name} here`)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
        {file ? <CaseFile key={file.id} file={file} desk={desk} run={run} ask={ask} onEditing={onEditing} /> : <p className="muted">Open a file to read and decide it.</p>}
      </div>
    </>
  );
}
