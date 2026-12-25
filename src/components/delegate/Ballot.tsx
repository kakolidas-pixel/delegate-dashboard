"use client";

/** The open ballot. A choice is made, then confirmed: a ballot cannot be changed. */
import { useState } from "react";
import type { PortalState } from "@/lib/portal";
import { Button, Paper } from "../ui";

type Open = NonNullable<PortalState["ballot"]>;
type Choice = "for" | "against" | "abstain";
const LABELS: Record<Choice, string> = { for: "For", against: "Against", abstain: "Abstain" };
const SEEN = {
  secret: "This ballot is secret. Only totals are seen.",
  board: "The Executive Board can see how you vote. The room sees totals.",
  public: "How your delegation votes will be shown with the result.",
};

export function Ballot({ ballot, onCast }: { ballot: Open; onCast: () => void }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function cast() {
    setSending(true);
    const response = await fetch("/api/delegate/ballot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voteId: ballot.voteId, choice }) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as { error?: string } | null;
    setSending(false);
    setSent(!!response?.ok);
    setProblem(response?.ok ? null : (body?.error ?? "The server did not answer. Try again; a ballot is only counted once."));
    onCast();
  }

  return (
    <section aria-label="Ballot">
      <Paper title="Ballot open" aside={`${ballot.majority}: ${ballot.needed} of ${ballot.eligible}`}>
        <p className="m-0 font-semibold">{ballot.question}</p>
        {ballot.cast || sent ? (
          <p className="m-0" role="status">
            Your delegation has voted{ballot.choice ? `: ${LABELS[ballot.choice]}` : ""}. It cannot be changed.
          </p>
        ) : (
          <>
            <p className="m-0 text-sm">{SEEN[ballot.visibility]}</p>
            <div className="ballot-choices" role="group" aria-label="Your vote">
              {(Object.keys(LABELS) as Choice[])
                .filter((c) => c !== "abstain" || ballot.mayAbstain)
                .map((c) => (
                  <Button key={c} className="vote-choice" aria-pressed={choice === c} onClick={() => setChoice(c)}>
                    {LABELS[c]}
                  </Button>
                ))}
            </div>
            <Button variant="live" disabled={!choice || sending} onClick={() => void cast()}>
              {choice ? `Cast your ballot: ${LABELS[choice]}` : "Choose how to vote"}
            </Button>
          </>
        )}
        {problem && (
          <p className="notice live" role="alert">
            {problem}
          </p>
        )}
      </Paper>
    </section>
  );
}
