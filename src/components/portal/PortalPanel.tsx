"use client";

/** What delegates may do now, the address they use, and the codes just issued. */
import { useCallback, useEffect, useRef, useState } from "react";
import { INTERNET_POLICIES, type InternetPolicy } from "@/lib/display/scenes";
import { CONTROLS, type Control } from "@/lib/portal";
import { qrPath } from "@/lib/qr";
import type { Controls, IssuedCode, PortalCommand } from "@/server/portal/controls";
import { Gavel } from "../Gavel";
import { useDisplay } from "../production/DisplayProvider";
import { useProceedings } from "../proceedings/Provider";
import { Button, DataTable, Heading } from "../ui";

type Status = { controls: Controls & { revision: number }; url: string | null };
type Without<T> = T extends unknown ? Omit<T, "expectedRevision"> : never;

export function usePortal() {
  const { documentsTick } = useProceedings();
  const [status, setStatus] = useState<Status | null>(null);
  const seen = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const take = useCallback((next: Status) => {
    seen.current = Math.max(seen.current, next.controls.revision);
    setStatus((old) => (old && next.controls.revision < old.controls.revision ? old : next));
  }, []);
  const [issued, setIssued] = useState<IssuedCode[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/eb/portal", { cache: "no-store" }).catch(() => null);
    if (response?.ok) take((await response.json()) as Status);
  }, [take]);
  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(id);
  }, [refresh, documentsTick]);

  const post = useCallback(
    async (command: Without<PortalCommand>) => {
      const response = await fetch("/api/eb/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(command.type === "control" ? { ...command, expectedRevision: seen.current } : command),
      }).catch(() => null);
      const body = (await response?.json().catch(() => null)) as (Status & { error?: string; issued?: IssuedCode[] }) | null;
      if (body?.controls) take(body);
      setProblem(response?.ok ? null : (body?.error ?? "The server did not answer. Check before repeating the action."));
      // Codes accumulate until hidden, so issuing one does not lose the last.
      if (body?.issued?.length) setIssued((old) => [...old.filter((o) => !body.issued!.some((n) => n.code === o.code)), ...body.issued!]);
    },
    [take],
  );
  // One at a time, so that a second switch is not sent before the first has answered.
  const run = useCallback(
    (command: Without<PortalCommand>) => {
      const attempt = queue.current.then(() => post(command));
      queue.current = attempt.catch(() => undefined);
      return attempt;
    },
    [post],
  );
  return { status, issued, hide: () => setIssued([]), problem, run };
}

function csvOf(codes: IssuedCode[], url: string | null) {
  // A leading =, +, - or @ would run as a formula in a spreadsheet.
  const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`;
  return ["code,delegation,access_code,address", ...codes.map((c) => [c.code, c.name, c.accessCode, url ?? ""].map(cell).join(","))].join("\n");
}

export function PortalPanel({ portal }: { portal: ReturnType<typeof usePortal> }) {
  const { status, issued, hide, problem, run } = portal;
  const display = useDisplay();
  if (!status) return null;
  const qr = status.url ? qrPath(status.url) : null;

  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csvOf(issued, status!.url)], { type: "text/csv" }));
    link.download = "delegate-access-codes.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <section aria-label="Delegate Portal" className="panel card">
      <h2 className="editorial-heading">Delegate Portal</h2>
      {problem && (
        <p className="notice live" role="alert">
          {problem}
        </p>
      )}
      <ul className="switches">
        {(Object.keys(CONTROLS) as Control[]).map((key) => {
          const open = status.controls[key];
          return (
            <li key={key}>
              <span>
                <b>{CONTROLS[key]}</b>
                <br />
                {open ? "Open" : "Closed"}
              </span>
              <Button variant="quiet" aria-label={`${open ? "Close" : "Open"} ${CONTROLS[key]}`} onClick={() => void run({ type: "control", control: key, open: !open })}>
                {open ? "Close" : "Open"}
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="muted m-0 text-sm">
        Each is separate. Nothing is open to delegates while the portal is closed. PDFs are also accepted only during lobbying, and amendments only
        within a resolution&apos;s window. Delegates can cast only the digital ballot the Board has opened. Chits are not built; that switch only changes what the portal says.
      </p>
      {display.status && (
        <div className="field">
          <label htmlFor="internet-status">Internet permission, as announced to delegates and the wall</label>
          <select id="internet-status" value={display.status.state.internetPolicy} onChange={(e) => void display.run({ type: "internet", policy: e.target.value as InternetPolicy })}>
            {Object.entries(INTERNET_POLICIES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      )}
      {qr && status.url ? (
        <div className="row">
          <svg className="portal-qr" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={`QR code for ${status.url}`}>
            <rect width={qr.size} height={qr.size} fill="#ffffff" />
            <path d={qr.path} fill="#000000" shapeRendering="crispEdges" />
          </svg>
          <p className="m-0 wrap-anywhere">
            Delegates open <b>{status.url}</b> and enter their code. The code is never part of the address.
          </p>
        </div>
      ) : (
        <p className="m-0">No QR code: set DELEGATE_PORTAL_URL to the portal&apos;s public address, ending in /delegate, and restart.</p>
      )}
      <Gavel label="Issue codes to all without one" again="Press again to issue" onConfirm={() => void run({ type: "issue_missing" })} />
      {issued.length > 0 && (
        <div className="panel" data-testid="issued-codes">
          <Heading level={2} title="New access codes" standfirst="Shown once. Only a fingerprint is kept on the server. Hand each delegation its own." />
          <DataTable
            caption="New access codes"
            rows={issued.map((c) => ({ id: c.code, ...c }))}
            empty={null}
            columns={[
              { header: "Delegation", cell: (c) => c.name },
              { header: "Access code", cell: (c) => <b data-testid={`code-${c.code}`}>{c.accessCode}</b> },
            ]}
          />
          <div className="row">
            <Button variant="quiet" onClick={download}>
              Download as CSV
            </Button>
            <Button variant="quiet" onClick={hide}>
              Hide the codes
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
