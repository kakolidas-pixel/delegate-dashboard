"use client";

import { useProceedings, type LinkState } from "./proceedings/Provider";

const WORDS: Record<LinkState, string> = {
  connecting: "Connecting to the server",
  open: "Connected to the server",
  lost: "Connection lost. Reconnecting. What you see may be out of date",
};

/** Persistent bar: connection from the heartbeat, what is saved, and why an action was refused. */
export function ConnectionStatus() {
  const { link, problem, dismiss, snapshot } = useProceedings();
  return (
    <>
      {problem && (
        <div className="notice live" role="alert">
          <p className="m-0">{problem}</p>
          <button type="button" className="btn" onClick={dismiss}>
            Dismiss
          </button>
        </div>
      )}
      <div className="status-bar" data-link={link}>
        <span role="status">{WORDS[link]}</span>
        <span className="ml-auto">Saved on the server · revision {snapshot.revision}</span>
      </div>
    </>
  );
}
