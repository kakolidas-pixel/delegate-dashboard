"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { waitingOnBoard } from "@/lib/procedure/waiting";
import type { Snapshot } from "@/server/proceedings";
import { CommandPalette } from "../CommandPalette";
import { ConnectionStatus } from "../ConnectionStatus";
import { ProceedingsProvider, useProceedings } from "../proceedings/Provider";
import { DisplayProvider } from "../production/DisplayProvider";
import { Monitor } from "../production/Monitor";
import { Masthead } from "./Masthead";
import { OrderBar } from "./OrderBar";

function Header({ member, crisis }: { member: string; crisis: boolean }) {
  const { committee, session, agendas, proceedings, counts } = useProceedings().snapshot;
  const { motions, points } = waitingOnBoard(proceedings);
  const waiting = session?.status === "open" ? motions + points : 0;
  return (
    <header className="topbar">
      <div className="topbar-main">
        <OrderBar waiting={waiting} />
        <form method="post" action="/api/eb/sign-out">
          <span className="muted">{member}</span>
          <button type="submit" className="btn quiet">
            Sign out
          </button>
        </form>
      </div>
      {/* The Crisis Directorate carries its own status bar. */}
      {!crisis && (
        <Masthead
          conference={committee.conference}
          abbreviation={committee.abbreviation}
          agenda={agendas.find((a) => a.id === session?.agendaId) ?? null}
          sessionNumber={session?.number ?? null}
          status={committee.status}
          attendance={counts}
          waiting={waiting}
          isDemo={committee.isDemo}
        />
      )}
    </header>
  );
}

export function BoardShell({ initial, member, children }: { initial: Snapshot; member: string; children: ReactNode }) {
  // Production has its own, larger monitors.
  const path = usePathname();
  const production = path === "/production";
  // A document needs the whole width for the original beside its text.
  const document = path.startsWith("/documents/");
  // The operations desk has three regions of its own and carries the wall monitor in the third.
  const desk = path === "/amendments";
  // The Directorate is separate from proceedings and does not carry the Chamber wall.
  const crisis = path.startsWith("/crisis");
  return (
    <ProceedingsProvider initial={initial}>
      <DisplayProvider>
      <div className="board">
        <a href="#workspace" className="skip-link">
          Skip to the workspace
        </a>
        <Header member={member} crisis={crisis} />
        <div className="zones" data-wide={production || undefined} data-full={document || desk || crisis || undefined}>
          <main id="workspace" className="workspace" tabIndex={-1}>
            {children}
          </main>
          {!production && !document && !desk && !crisis && <Monitor />}
        </div>
        <div className="actions">
          <CommandPalette />
        </div>
        <div>
          <ConnectionStatus />
        </div>
      </div>
      </DisplayProvider>
    </ProceedingsProvider>
  );
}
