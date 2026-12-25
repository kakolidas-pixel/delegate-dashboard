/** One file: its submissions, what connects them, the decision and what follows from it. */
import { useCallback, useEffect, useState } from "react";
import { NO_CONSEQUENCE, OUTCOMES, outcomeProblem, PROGRESS, RELATION_LABELS, LINK_RELATIONS, type AdjudicationCommand, type LinkRelation, type Outcome, type Progress } from "@/lib/crisis/adjudication";
import { TYPE_LABELS } from "@/lib/crisis/documents";
import type { AdjudicationDesk, CaseView, SubmissionView } from "@/server/crisis/adjudication";
import type { CrisisSuggestions } from "@/server/crisis/assist";
import { Button, Notice } from "../../ui";
import { RichView, Signatures, when } from "../documents/parts";
import { CaseAssist, Pencil, type Ask } from "./Assist";
import { ChangeSet } from "./ChangeSet";

export type Desk = AdjudicationDesk & { ai: CrisisSuggestions };
export type Run = (command: AdjudicationCommand) => Promise<{ draftId?: string } | null>;

export const titleFor = (desk: Desk, documentId: string) => {
  const view = desk.submissions.find((s) => s.view.id === documentId)?.view;
  return view?.versions.find((v) => v.number === view.submittedVersion)?.title ?? "a submission";
};

export function CaseFile({ file, desk, run, ask, onEditing }: { file: CaseView; desk: Desk; run: Run; ask: Ask; onEditing: (editing: boolean) => void }) {
  // A form keeps the revision it was started from, so that the other chair's change is noticed, not overwritten.
  const [header, setHeader] = useState<{ title: string; assigneeId: number | null; revision: number } | null>(null);
  const [told, setTold] = useState("");
  const [decision, setDecision] = useState<{ outcome: Outcome; progress: Progress; account: string; acknowledged: boolean; revision: number } | null>(null);
  const [note, setNote] = useState("");
  const [draftTitle, setDraftTitle] = useState(`Consequences: ${file.title}`);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const busyEditing = header !== null || decision !== null || note !== "" || changing;
  useEffect(() => onEditing(busyEditing), [busyEditing, onEditing]);
  const editingChange = useCallback((value: boolean) => setChanging(value), []);

  const h = header ?? { title: file.title, assigneeId: file.assigneeId, revision: file.revision };
  const d = decision ?? {
    outcome: file.decision?.outcome ?? ("deferred" as Outcome),
    progress: file.decision?.progress ?? ("none" as Progress),
    account: file.decision?.account ?? "",
    acknowledged: false,
    revision: file.revision,
  };
  const others = desk.present.filter((p) => p.caseId === file.id && p.memberId !== desk.me);
  const stale = (header && header.revision !== file.revision) || (decision && decision.revision !== file.revision);
  const problem = outcomeProblem(d.outcome, d.progress);
  const submissions = file.documents.map((doc) => ({ ...doc, submission: desk.submissions.find((s) => s.view.id === doc.id)! }));
  const openDrafts = file.drafts.filter((x) => x.status === "draft");
  const shownDraft = openDrafts.find((x) => x.id === draftId) ?? openDrafts[0];

  return (
    <article className="panel card" aria-label={`File: ${file.title}`}>
      {others.length > 0 && <Notice>{others.map((p) => `${p.name} is ${p.editing ? "editing" : "reading"} this file`).join("; ")}.</Notice>}
      {stale && (
        <Notice
          action={
            <Button
              variant="quiet"
              onClick={() => {
                setHeader(null);
                setDecision(null);
              }}
            >
              Drop my changes and show theirs
            </Button>
          }
        >
          {file.updatedBy} changed this file after you started editing. Your entry is kept here but will not be saved over theirs.
        </Notice>
      )}
      <form
        className="row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run({ type: "case.update", caseId: file.id, expectedRevision: h.revision, title: h.title, assigneeId: h.assigneeId })) setHeader(null);
        }}
      >
        <div className="field grow">
          <label htmlFor="case-title">File title</label>
          <input id="case-title" value={h.title} required maxLength={200} onChange={(e) => setHeader({ ...h, title: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="case-owner">Assigned to</label>
          <select id="case-owner" value={h.assigneeId ?? ""} onChange={(e) => setHeader({ ...h, assigneeId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Nobody</option>
            {desk.board.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={!header}>
          Save
        </Button>
      </form>
      <p className="muted m-0">
        Last changed by {file.updatedBy}, {when(file.updatedAt)}. Arrival order does not decide what happened first.
      </p>

      <section aria-label="Submissions in this file">
        <h3 className="editorial-heading">Submissions</h3>
        <ul className="records">
          {submissions.map((s) => (
            <li key={s.id}>
              <Filed entry={s} file={file} desk={desk} run={run} ask={ask} />
            </li>
          ))}
          {!submissions.length && <li className="muted">The file is empty. Add submissions from the list.</li>}
        </ul>
      </section>

      <section aria-label="Assistance">
        <h3 className="editorial-heading">Assistance</h3>
        <CaseAssist ai={desk.ai} caseId={file.id} titleOf={(id) => titleFor(desk, id)} ask={ask} />
      </section>

      <form
        className="panel"
        aria-label="Decision"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run({ type: "case.decide", caseId: file.id, expectedRevision: d.revision, outcome: d.outcome, progress: d.progress, account: d.account, acknowledged: d.acknowledged })) setDecision(null);
        }}
      >
        <h3 className="editorial-heading">Decision</h3>
        {file.warnings.length > 0 && (
          <ul className="m-0 pl-5">
            {file.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        )}
        <div className="row">
          <div className="field">
            <label htmlFor="case-outcome">Outcome</label>
            <select id="case-outcome" value={d.outcome} onChange={(e) => setDecision({ ...d, outcome: e.target.value as Outcome })}>
              {Object.entries(OUTCOMES).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="case-progress">Progress of the action</label>
            <select id="case-progress" value={d.progress} onChange={(e) => setDecision({ ...d, progress: e.target.value as Progress })}>
              {Object.entries(PROGRESS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="case-account">Account of the outcome (kept to the Board unless disclosed)</label>
          <textarea id="case-account" rows={4} value={d.account} maxLength={20000} onChange={(e) => setDecision({ ...d, account: e.target.value })} />
        </div>
        {file.warnings.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={d.acknowledged} onChange={(e) => setDecision({ ...d, acknowledged: e.target.checked })} /> I have checked the points above
          </label>
        )}
        {problem && <p className="m-0">{problem}</p>}
        <div className="row">
          <Button type="submit" disabled={Boolean(problem) || !file.documents.length}>
            {file.decision ? "Record the revised decision" : "Record the decision"}
          </Button>
        </div>
        <p className="muted m-0">Recording a decision changes nothing in the world. Consequences are drafted and published separately.</p>
        {file.decision && file.decision.history.length > 0 && (
          <details>
            <summary>History of this decision</summary>
            <ul className="m-0 pl-5">
              {file.decision.history.map((r) => (
                <li key={r.revision}>
                  {when(r.at)}: {OUTCOMES[r.outcome]}, {PROGRESS[r.progress].toLowerCase()}
                </li>
              ))}
            </ul>
          </details>
        )}
      </form>

      {file.decision && (
        <form
          className="panel"
          aria-label="Outcome release"
          onSubmit={async (e) => {
            e.preventDefault();
            const recorded = `${OUTCOMES[file.decision!.outcome]}, ${PROGRESS[file.decision!.progress].toLowerCase()}`;
            if (!window.confirm(`Tell the authors and joint signatories: ${recorded}${told.trim() ? `, with your message` : ""}. This cannot be taken back.`)) return;
            if (await run({ type: "outcome.release", caseId: file.id, expectedRevision: file.revision, message: told })) setTold("");
          }}
        >
          <h3 className="editorial-heading">Tell the delegations</h3>
          <p className="muted m-0">
            Sends the recorded outcome and progress, and the message below, to the authors and joint signatories of the submissions answered. The account above and internal notes are not sent.
          </p>
          <div className="field">
            <label htmlFor="case-message">Message to the delegations (optional)</label>
            <textarea id="case-message" rows={3} value={told} maxLength={4000} onChange={(e) => setTold(e.target.value)} />
          </div>
          <div className="row">
            <Button type="submit">Release the outcome</Button>
          </div>
          {file.released.map((r, i) => (
            <p key={i} className="m-0">
              Released {when(r.at)} by {r.releasedBy} on {titleFor(desk, r.documentId)}: {OUTCOMES[r.outcome]}, {PROGRESS[r.progress].toLowerCase()}
              {r.message && `. “${r.message}”`}
            </p>
          ))}
        </form>
      )}

      <section className="panel" aria-label="Consequences">
        <h3 className="editorial-heading">Consequences</h3>
        {!file.decision && <p className="muted m-0">Record an outcome first.</p>}
        {file.decision && NO_CONSEQUENCE.includes(file.decision.outcome) && <p className="muted m-0">No consequence is published under this outcome.</p>}
        {file.drafts
          .filter((x) => x.status !== "draft")
          .map((x) => (
            <p key={x.id} className="m-0">
              {x.title}: {x.status === "committed" ? `published (${x.changes} changes)` : "discarded"}.
            </p>
          ))}
        {file.decision && !NO_CONSEQUENCE.includes(file.decision.outcome) && (
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              const done = await run({ type: "changes.start", caseId: file.id, title: draftTitle });
              if (done?.draftId) setDraftId(done.draftId);
            }}
          >
            <div className="field grow">
              <label htmlFor="case-draft">New change set</label>
              <input id="case-draft" value={draftTitle} required maxLength={200} onChange={(e) => setDraftTitle(e.target.value)} />
            </div>
            <Button type="submit">Start</Button>
          </form>
        )}
        {openDrafts.length > 1 && (
          <div className="field">
            <label htmlFor="case-drafts">Open change set</label>
            <select id="case-drafts" value={shownDraft?.id} onChange={(e) => setDraftId(e.target.value)}>
              {openDrafts.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title} ({x.changes})
                </option>
              ))}
            </select>
          </div>
        )}
        {desk.overlaps
          .filter((o) => o.draftId === shownDraft?.id)
          .map((o, i) => (
            <Notice key={i}>
              “{o.object}” is also changed by the draft “{o.otherDraft}”. Whichever is published second will be refused until redrafted.
            </Notice>
          ))}
        {shownDraft && <ChangeSet key={shownDraft.id} draftId={shownDraft.id} held={desk.held} onEditing={editingChange} onSettled={() => setDraftId(null)} />}
      </section>

      <section className="panel" aria-label="Internal notes">
        <h3 className="editorial-heading">Board notes (never sent)</h3>
        <ul className="records">
          {file.notes.map((n) => (
            <li key={n.id}>
              <span className="world-body">{n.body}</span>
              <span className="muted">
                {n.author}, {when(n.at)}
              </span>
            </li>
          ))}
        </ul>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run({ type: "note.add", caseId: file.id, body: note })) setNote("");
          }}
        >
          <div className="field grow">
            <label htmlFor="case-note">Add a note</label>
            <textarea id="case-note" rows={2} value={note} required maxLength={4000} onChange={(e) => setNote(e.target.value)} />
          </div>
          <Button type="submit">Add</Button>
        </form>
      </section>
    </article>
  );
}

function Filed({ entry, file, desk, run, ask }: { entry: CaseView["documents"][number] & { submission: SubmissionView }; file: CaseView; desk: Desk; run: Run; ask: Ask }) {
  const { view, links, clarifications } = entry.submission;
  const version = view.versions.find((v) => v.number === view.submittedVersion)!;
  const [question, setQuestion] = useState("");
  const [relation, setRelation] = useState<LinkRelation>("conflicts");
  const [other, setOther] = useState("");
  const [why, setWhy] = useState("");
  const reply = desk.ai.responses[view.id];

  return (
    <details>
      <summary>
        <b>{version.title}</b> · {TYPE_LABELS[view.type]} · {view.author}
        {entry.withdrawn && " · withdrawn"}
        {entry.newer && " · newer version not yet read"}
        {entry.sinceDecision && " · added since the decision"}
      </summary>
      <div className="panel">
        {entry.newer && (
          <Button onClick={() => void run({ type: "case.read", caseId: file.id, expectedRevision: file.revision, documentId: view.id, version: version.number })}>Mark version {version.number} as read</Button>
        )}
        <p className="muted m-0">
          Version {version.number}. Authorship is confidential.{version.addressee && ` To: ${version.addressee}.`}
        </p>
        <RichView value={version.body} />
        {version.files.map((f) => (
          <a key={f.id} href={`/api/eb/crisis/attachments?id=${f.id}`}>
            {f.name}
          </a>
        ))}
        <Signatures version={version} />

        <h4 className="editorial-heading">Connections</h4>
        <ul className="records">
          {links.map((l) => (
            <li key={`${l.fromId}:${l.toId}:${l.relation}`} className="row">
              <span>
                {l.relation === "depends_on" && l.toId === view.id ? "Is depended on by" : `This ${RELATION_LABELS[l.relation]}`} “{l.other}”{l.note && `: ${l.note}`}
              </span>
              <Button variant="quiet" onClick={() => void run({ type: "link.remove", fromId: l.fromId, toId: l.toId, relation: l.relation })}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run({ type: "link.add", fromId: view.id, toId: other, relation, note: why })) {
              setOther("");
              setWhy("");
            }
          }}
        >
          <div className="field">
            <label htmlFor={`rel-${view.id}`}>This submission</label>
            <select id={`rel-${view.id}`} value={relation} onChange={(e) => setRelation(e.target.value as LinkRelation)}>
              {LINK_RELATIONS.map((r) => (
                <option key={r} value={r}>
                  {RELATION_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor={`to-${view.id}`}>Other submission</label>
            <select id={`to-${view.id}`} value={other} required onChange={(e) => setOther(e.target.value)}>
              <option value="">Choose</option>
              {desk.submissions
                .filter((s) => s.view.id !== view.id)
                .map((s) => (
                  <option key={s.view.id} value={s.view.id}>
                    {titleFor(desk, s.view.id)} ({s.view.author})
                  </option>
                ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor={`why-${view.id}`}>Why (optional)</label>
            <input id={`why-${view.id}`} value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} />
          </div>
          <Button type="submit">Record</Button>
        </form>

        <h4 className="editorial-heading">Clarification</h4>
        <ul className="records">
          {clarifications.map((c) => (
            <li key={c.id}>
              <span>
                <b>Asked</b> {when(c.askedAt)}: {c.question}
              </span>
              <span className="world-body">
                {c.answer ? `Reply, ${when(c.answeredAt!)}: ${c.answer}` : c.cancelled ? "Withdrawn by the Board." : "Awaiting a reply."}
              </span>
              {!c.answer && !c.cancelled && (
                <Button variant="quiet" onClick={() => void run({ type: "clarify.cancel", clarificationId: c.id })}>
                  Withdraw question
                </Button>
              )}
            </li>
          ))}
        </ul>
        {!entry.withdrawn && (
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run({ type: "clarify.ask", documentId: view.id, question })) setQuestion("");
            }}
          >
            <div className="field grow">
              <label htmlFor={`ask-${view.id}`}>Ask {view.author}</label>
              <textarea id={`ask-${view.id}`} rows={2} value={question} required maxLength={4000} onChange={(e) => setQuestion(e.target.value)} />
            </div>
            <Button type="submit">Send question</Button>
          </form>
        )}

        {view.type === "communique" && desk.ai.features.crisis_response && !entry.withdrawn && (
          <>
            <Button variant="quiet" disabled={desk.ai.suspended} onClick={() => ask("crisis_response", { documentId: view.id })}>
              Draft a simulated reply
            </Button>
            <Pencil answer={reply ?? null}>
              {(r) => (
                <>
                  <p className="world-body">{r.reply}</p>
                  <p className="m-0">Check: {r.caution}</p>
                  <p className="m-0">Nothing is sent. To reply, write it yourself on the Submissions page.</p>
                </>
              )}
            </Pencil>
          </>
        )}
        <Button variant="quiet" onClick={() => void run({ type: "case.remove", caseId: file.id, expectedRevision: file.revision, documentId: view.id })}>
          Take out of this file
        </Button>
      </div>
    </details>
  );
}
