"use client";

/** The Document Registry: submit a PDF, and see where every draft stands. */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DOCUMENT_STATUS } from "@/lib/resolution/types";
import type { DocumentSummary } from "@/server/documents/service";
import { useProceedings } from "../proceedings/Provider";
import { Button, EmptyState, Heading } from "../ui";

export function Registry({ initial }: { initial: DocumentSummary[] }) {
  const { snapshot, documentsTick } = useProceedings();
  const [documents, setDocuments] = useState(initial);
  const [agendaId, setAgendaId] = useState(snapshot.session?.agendaId ?? snapshot.agendas[0]?.id ?? 0);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/eb/documents", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setDocuments(((await response.json()) as { documents: DocumentSummary[] }).documents);
  }, []);
  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(id);
  }, [refresh, documentsTick]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const chosen = file.current?.files?.[0];
    if (!chosen) return setProblem("Choose a PDF first.");
    setBusy(true);
    const body = new FormData();
    body.set("file", chosen);
    body.set("agendaId", String(agendaId));
    const response = await fetch("/api/eb/documents", { method: "POST", body }).catch(() => null);
    const reply = (await response?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    setProblem(response?.ok ? null : (reply?.error ?? "The server did not answer. Check the registry before sending the file again."));
    if (response?.ok && file.current) file.current.value = "";
    void refresh();
  }

  return (
    <div className="panel">
      <Heading title="Document Registry" standfirst="Submit a draft as a PDF. The file is kept exactly as received; its text is verified against it before it counts." />
      {problem && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}
      <form className="row" onSubmit={submit} aria-label="Submit a draft resolution">
        <div className="field grow">
          <label htmlFor="pdf">Draft resolution (PDF, up to 15 MB)</label>
          <input id="pdf" ref={file} type="file" accept="application/pdf,.pdf" />
        </div>
        <div className="field">
          <label htmlFor="agenda">Agenda</label>
          <select id="agenda" value={agendaId} onChange={(e) => setAgendaId(Number(e.target.value))}>
            {snapshot.agendas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code}: {a.title}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="live" disabled={busy}>
          {busy ? "Sending" : "Register the draft"}
        </Button>
      </form>

      {snapshot.agendas.map((agenda) => {
        const rows = documents.filter((d) => d.agendaId === agenda.id);
        return (
          <section key={agenda.id} aria-label={`Agenda ${agenda.code}`}>
            <h2 className="editorial-heading">
              Agenda {agenda.code}: {agenda.title}
            </h2>
            {rows.length ? (
              <ul className="records">
                {rows.map((d) => (
                  <li key={d.id} className="row">
                    <span className="registry-name">
                      <Link href={`/documents/${d.id}`}>
                        <b>{d.reference}</b> {d.title || d.originalName}
                      </Link>
                      {d.submittedBy && <span className="muted">Submitted by {d.submittedBy} through the portal</span>}
                      {d.error && <span className="muted">{d.error}</span>}
                    </span>
                    <span>
                      {DOCUMENT_STATUS[d.status]}
                      {d.version > 1 ? ` (version ${d.version})` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Nothing registered">No draft has been submitted on this agenda.</EmptyState>
            )}
          </section>
        );
      })}
    </div>
  );
}
