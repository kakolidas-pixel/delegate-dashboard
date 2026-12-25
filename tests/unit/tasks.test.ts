import { describe, expect, it } from "vitest";
import type { DelegateDesk, DocumentView } from "@/lib/crisis/documents";
import { tasksOf } from "@/lib/crisis/tasks";

const doc = (id: string, part: Partial<DocumentView>, complete = false) =>
  ({ id, type: "directive", mine: true, author: "Aldmere", status: "draft", may: { sign: false, decline: false, revoke: false }, versions: [{ title: id, complete }], ...part }) as DocumentView;

describe("what waits on a delegation", () => {
  it("lists questions, signatures, completed joint documents and unsent drafts, in that order", () => {
    const desk = {
      clarifications: [
        { id: "q1", title: "Plan", answer: "" },
        { id: "q2", title: "Old", answer: "Done" },
      ],
      documents: [
        doc("draft", {}),
        doc("ready", { status: "open" }, true),
        doc("waiting", { status: "open" }),
        doc("sign", { mine: false, status: "open", may: { sign: true, decline: true, revoke: false } }),
        doc("theirs", { mine: false, status: "submitted" }),
        doc("sent", { status: "submitted" }),
      ],
    } as unknown as DelegateDesk;
    expect(tasksOf(desk).map((t) => t.key)).toEqual(["question:q1", "sign:sign", "ready:ready", "draft:draft"]);
  });
});
