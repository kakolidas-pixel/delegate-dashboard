/** What waits on a delegation, read from its own desk. Nothing here is beyond what it has been sent. */
import { TYPE_LABELS, type DelegateDesk } from "./documents";

export type Task = { key: string; text: string; action: string; documentId: string | null };

export function tasksOf(desk: DelegateDesk): Task[] {
  const questions: Task[] = desk.clarifications
    .filter((c) => !c.answer)
    .map((c) => ({ key: `question:${c.id}`, text: `The Board has a question about “${c.title || "your document"}”.`, action: "Answer", documentId: null }));
  const signatures: Task[] = [];
  const ready: Task[] = [];
  const drafts: Task[] = [];
  for (const d of desk.documents) {
    const latest = d.versions.at(-1)!;
    const name = `“${latest.title || "Untitled"}”`;
    const kind = TYPE_LABELS[d.type].toLowerCase();
    if (d.may.sign) signatures.push({ key: `sign:${d.id}`, text: `${d.author} asks you to sign ${name}.`, action: "Read it", documentId: d.id });
    else if (!d.mine) continue;
    else if (d.status === "draft") drafts.push({ key: `draft:${d.id}`, text: `Your ${kind} ${name} has not been sent.`, action: "Finish it", documentId: d.id });
    else if (d.status === "open" && d.type !== "agreement" && latest.complete)
      ready.push({ key: `ready:${d.id}`, text: `Everyone has signed ${name}. It still has to be sent.`, action: "Send it", documentId: d.id });
  }
  return [...questions, ...signatures, ...ready, ...drafts];
}
