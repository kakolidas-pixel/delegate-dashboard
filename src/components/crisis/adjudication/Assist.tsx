/** The local model's answers, in pencil. No button here records, publishes or sends anything. */
import { JOB_STATUS, waitText } from "@/lib/ai";
import type { ReactNode } from "react";
import type { CrisisAnswer, CrisisSuggestions } from "@/server/crisis/assist";
import { Button } from "../../ui";
import type { CrisisKind } from "@/server/ai/crisis-tasks";

export type Ask = (task: CrisisKind, target?: { caseId?: string }) => void;

export function Pencil<K extends CrisisKind>({ answer, children }: { answer: CrisisAnswer<K>; children: (result: NonNullable<NonNullable<CrisisAnswer<K>>["result"]>) => ReactNode }) {
  if (!answer) return null;
  return (
    <div className="pencil">
      {answer.result ? (
        <>
          {children(answer.result)}
          {answer.cut.length > 0 && <p className="m-0">Only the opening of these was read: {answer.cut.join("; ")}.</p>}
          <p className="m-0">Suggestion from the local model. It may be wrong: read the text.</p>
        </>
      ) : (
        <span>
          Local model: {JOB_STATUS[answer.status].toLowerCase()}. {answer.wait && `${waitText(answer.wait)}. `}
          {answer.error}
        </span>
      )}
    </div>
  );
}

export function CaseAssist({ ai, caseId, titleOf, ask }: { ai: CrisisSuggestions; caseId: string; titleOf: (documentId: string) => string; ask: Ask }) {
  const offered = (
    [
      ["crisis_summary", "Summarise"],
      ["crisis_extraction", "List actors and gaps"],
      ["crisis_contradiction", "Find contradictions"],
      ["crisis_continuity", "Check continuity"],
      
    ] as const
  ).filter(([task]) => ai.features[task]);
  if (!offered.length) return <p className="muted m-0">AI assistance for this file is switched off. It can be turned on in Settings.</p>;
  const name = (refs: Record<number, string>, n: number) => titleOf(refs[n]!);
  return (
    <>
      {ai.suspended && <p className="m-0">AI assistance is suspended. Everything on this page works without it.</p>}
      <div className="row">
        {offered.map(([task, label]) => (
          <Button key={task} variant="quiet" disabled={ai.suspended} onClick={() => ask(task, { caseId })}>
            {label}
          </Button>
        ))}
      </div>
      <Pencil answer={ai.summary}>
        {(r) => (
          <>
            <p className="m-0">{r.summary}</p>
            <ul className="m-0 pl-5">
              {r.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </>
        )}
      </Pencil>
      <Pencil answer={ai.extraction}>
        {(r) => (
          <>
            {(["actors", "places", "resources", "timing"] as const).map((k) => (
              <p className="m-0" key={k}>
                <b>{k[0]!.toUpperCase() + k.slice(1)}:</b> {r[k].length ? r[k].join("; ") : "none named"}
              </p>
            ))}
            {r.unspecified.length > 0 && (
              <ul className="m-0 pl-5">
                {r.unspecified.map((u, i) => (
                  <li key={i}>
                    “{name(ai.extraction!.refs, u.n)}” does not say: {u.missing}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Pencil>
      <Pencil answer={ai.contradiction}>
        {(r) =>
          r.contradictions.length ? (
            <ul className="m-0 pl-5">
              {r.contradictions.map((c, i) => (
                <li key={i}>
                  “{name(ai.contradiction!.refs, c.a)}” and “{name(ai.contradiction!.refs, c.b)}”: {c.explanation}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0">No contradiction found.</p>
          )
        }
      </Pencil>
      <Pencil answer={ai.continuity}>
        {(r) =>
          r.concerns.length ? (
            <ul className="m-0 pl-5">
              {r.concerns.map((c, i) => (
                <li key={i}>
                  “{name(ai.continuity!.refs, c.n)}” against “{ai.continuity!.records[c.r]}”: {c.concern}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0">No inconsistency with the record found.</p>
          )
        }
      </Pencil>
    </>
  );
}
