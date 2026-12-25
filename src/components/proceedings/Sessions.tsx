"use client";

import { useState } from "react";
import { Gavel } from "../Gavel";
import { Button } from "../ui";
import { useProceedings } from "./Provider";

const STATUS = { scheduled: "Scheduled", open: "Open", suspended: "Suspended", adjourned: "Adjourned" } as const;

/** Create, choose, open, suspend and adjourn sessions. One session sits at a time. */
export function Sessions() {
  const { snapshot, send } = useProceedings();
  const { session, sessions, agendas } = snapshot;
  const [agendaId, setAgendaId] = useState(agendas[0]?.id ?? 0);
  const sitting = session?.status === "open" || session?.status === "suspended";
  const code = (id: number | null) => agendas.find((a) => a.id === id)?.code ?? "?";

  return (
    <section aria-label="Sessions" className="panel">
      <h2 className="editorial-heading">Sessions</h2>
      <p className="m-0">
        {session ? `Session ${session.number}, Agenda ${code(session.agendaId)}: ${STATUS[session.status].toLowerCase()}.` : "No session yet."}
      </p>
      <div className="row">
        {session?.status === "scheduled" && (
          <>
            <div className="field">
              <label htmlFor="session-agenda">Agenda for session {session.number}</label>
              <select id="session-agenda" value={session.agendaId ?? ""} onChange={(e) => void send({ type: "session.setAgenda", agendaId: Number(e.target.value) })}>
                {agendas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code}: {a.title}
                  </option>
                ))}
              </select>
            </div>
            <Button variant="live" onClick={() => void send({ type: "session.open" })}>
              {snapshot.committee.status === "not_opened" ? "Open the committee" : "Open the session"}
            </Button>
          </>
        )}
        {session?.status === "open" && <Button onClick={() => void send({ type: "session.suspend" })}>Suspend the session</Button>}
        {session?.status === "suspended" && (
          <Button variant="live" onClick={() => void send({ type: "session.resume" })}>
            Resume the session
          </Button>
        )}
        {sitting && <Gavel label="Adjourn the session" onConfirm={() => void send({ type: "session.adjourn" })} />}
      </div>
      {!sitting && (
        <div className="row">
          <div className="field">
            <label htmlFor="new-agenda">New session on</label>
            <select id="new-agenda" value={agendaId} onChange={(e) => setAgendaId(Number(e.target.value))}>
              {agendas.map((a) => (
                <option key={a.id} value={a.id}>
                  Agenda {a.code}
                </option>
              ))}
            </select>
          </div>
          <Button variant="quiet" onClick={() => void send({ type: "session.create", agendaId })}>
            Schedule session
          </Button>
          {sessions.length > 1 && (
            <div className="field">
              <label htmlFor="pick-session">Working session</label>
              <select id="pick-session" value={session?.id ?? ""} onChange={(e) => void send({ type: "session.select", sessionId: Number(e.target.value) })}>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    Session {s.number}, Agenda {code(s.agendaId)}, {STATUS[s.status].toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
