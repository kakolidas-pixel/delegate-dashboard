"use client";

/** Executive Board accounts: add a chair, give a new password, disable or restore. */
import { useCallback, useEffect, useState } from "react";
import type { AccountCommand, IssuedPassword } from "@/server/auth/accounts";
import { Gavel } from "../Gavel";
import { Button, DataTable, Field, Heading, Notice } from "../ui";

type Account = { id: number; name: string; username: string; disabled: boolean };
type Reply = { accounts?: Account[]; me?: number; issued?: IssuedPassword | null; error?: string };

export function Accounts() {
  const [list, setList] = useState<{ accounts: Account[]; me: number } | null>(null);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ displayName: "", username: "" });

  const take = useCallback((body: Reply | null) => {
    if (body?.accounts) setList({ accounts: body.accounts, me: body.me! });
  }, []);
  useEffect(() => {
    void fetch("/api/eb/accounts", { cache: "no-store" })
      .then((r) => r.json())
      .then(take)
      .catch(() => setError("The server did not answer."));
  }, [take]);

  async function send(command: AccountCommand): Promise<boolean> {
    setBusy(true);
    const response = await fetch("/api/eb/accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as Reply | null;
    setBusy(false);
    take(body);
    setError(response?.ok ? "" : (body?.error ?? "The server did not answer. Nothing may have changed."));
    if (body?.issued) setIssued(body.issued);
    return !!response?.ok;
  }

  return (
    <section aria-label="Executive Board" className="panel card mb-6">
      <Heading level={2} title="Executive Board" standfirst="Every chair has the same authority. A disabled account is signed out at once and keeps its place in the record." />
      {error && <Notice live>{error}</Notice>}
      {issued && (
        <Notice
          action={
            <Button variant="quiet" onClick={() => setIssued(null)}>
              I have noted it
            </Button>
          }
        >
          {issued.name} signs in as <b>{issued.username}</b> with the password <b className="select-all font-mono">{issued.password}</b>. It is shown only now.
        </Notice>
      )}
      {!list ? (
        <p className="muted m-0">Loading the accounts.</p>
      ) : (
        <DataTable
          caption="Executive Board accounts"
          rows={list.accounts}
          empty={null}
          columns={[
            { header: "Name", cell: (u) => (u.id === list.me ? `${u.name} (you)` : u.name) },
            { header: "Username", cell: (u) => u.username },
            { header: "Account", cell: (u) => (u.disabled ? "Disabled" : "Active") },
            {
              header: "Action",
              cell: (u) =>
                u.disabled ? (
                  <Button variant="quiet" disabled={busy} aria-label={`Enable ${u.name}`} onClick={() => void send({ type: "enable", userId: u.id })}>
                    Enable
                  </Button>
                ) : (
                  <div className="row">
                    <Gavel label={`New password for ${u.name}`} again="Press again to replace it" disabled={busy} onConfirm={() => void send({ type: "reset", userId: u.id })} />
                    {u.id !== list.me && <Gavel label={`Disable ${u.name}`} disabled={busy} onConfirm={() => void send({ type: "disable", userId: u.id })} />}
                  </div>
                ),
            },
          ]}
        />
      )}
      <form
        className="panel"
        aria-label="Add a chair"
        onSubmit={(e) => {
          e.preventDefault();
          void send({ type: "add", ...draft }).then((ok) => ok && setDraft({ displayName: "", username: "" }));
        }}
      >
        <div className="times">
          <Field id="chair-name" label="Chair's name" value={draft.displayName} maxLength={80} required onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} />
          <Field id="chair-username" label="Username" value={draft.username} minLength={3} maxLength={40} required autoCapitalize="none" autoComplete="off" onChange={(e) => setDraft({ ...draft, username: e.target.value })} />
        </div>
        <div>
          <Button type="submit" variant="quiet" disabled={busy}>
            Add chair
          </Button>
        </div>
      </form>
    </section>
  );
}
