"use client";

/** The contextual inspector: a nation or a record, and the way to whatever is connected to it. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Target } from "@/lib/crisis/directorate";
import type { Panel as Contents } from "@/server/crisis/inspect";
import { Button } from "../../ui";

export function Panel({ target, as, audience, onOpen, onLocate, onBack, onClose }: { target: Target; as: string; audience: string; onOpen: (t: Target) => void; onLocate: (id: string) => void; onBack: (() => void) | null; onClose: () => void }) {
  const key = `${target.type}/${target.id}/${as}`;
  // Kept with the key it answers, so one record's details are never shown under another's name.
  const [got, setGot] = useState<{ key: string; panel?: Contents; error?: string } | null>(null);
  const load = useCallback(async () => {
    const response = await fetch(`/api/eb/crisis/directorate/record?${new URLSearchParams({ type: target.type, id: target.id, as })}`, { cache: "no-store" }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (Contents & { error?: string }) | null;
    if (response?.ok && body) setGot({ key, panel: body });
    else setGot({ key, error: body?.error ?? "The server did not answer." });
  }, [key, target.type, target.id, as]);
  useEffect(() => {
    const first = window.setTimeout(load, 0);
    const every = window.setInterval(load, 8000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [load]);

  const current = got?.key === key ? got : null;
  const panel = current?.panel;
  return (
    <aside className="dir-panel sheet white" aria-label="Inspector" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="stock">
        <b>{panel?.kind ?? "Inspector"}</b>
        <span>{as ? `As sent to ${audience}` : "Board view, confidential"}</span>
      </div>
      {!current && <p className="m-0">Reading…</p>}
      {current?.error && <p className="m-0">{current.error}</p>}
      {panel && (
        <>
          <h2 className="editorial-heading">{panel.title}</h2>
          {panel.facts.length > 0 && (
            <dl>
              {panel.facts.map(([term, value], i) => (
                <div key={`${term}-${i}`}>
                  <dt>{term}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {panel.text && <p className="world-body">{panel.text}</p>}
          {!panel.facts.length && !panel.text && !panel.groups.length && <p className="m-0">{panel.restricted ? "This audience is sent nothing further." : "Nothing is recorded yet."}</p>}
          {panel.groups.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h3>
                {group.label} ({group.links.length})
              </h3>
              <ul>
                {group.links.map((link) => (
                  <li key={`${link.type}-${link.id}`}>
                    <button type="button" onClick={() => onOpen(link)}>
                      <b>{link.title}</b> <span>{link.detail}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      <div className="row">
        {onBack && (
          <Button variant="quiet" onClick={onBack}>
            Back
          </Button>
        )}
        {panel?.locate && (
          <Button variant="quiet" onClick={() => onLocate(panel.locate!)}>
            Show on map
          </Button>
        )}
        {panel?.workspace && (
          <Link className="btn quiet" href={panel.workspace.href}>
            {panel.workspace.label}
          </Link>
        )}
        <Button variant="quiet" onClick={onClose}>
          Close
        </Button>
      </div>
    </aside>
  );
}
