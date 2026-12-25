"use client";

/** Keeps the War Cabinet in step with the server, and catches up after a lost connection. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { DelegateDesk } from "@/lib/crisis/documents";
import type { CabinetState } from "@/server/crisis/notices";

const POLL_MS = 8000;
const URL_ = "/api/delegate/crisis";

export type CabinetLoad = CabinetState & { tag: string };

export function useCabinet(initial: CabinetLoad) {
  const [state, setState] = useState<CabinetState>(initial);
  const [lost, setLost] = useState(false);
  const tag = useRef(initial.tag);
  /** Moves with every change made here, so that an answer asked for earlier is dropped. */
  const writes = useRef(0);

  const refresh = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const asked = writes.current;
    const response = await fetch(`${URL_}?tag=${tag.current}`, { cache: "no-store" }).catch(() => null);
    // Signed out, revoked or regenerated: show the sign-in page.
    if (response?.status === 401) return location.replace("/delegate");
    const next = response?.ok ? ((await response.json().catch(() => null)) as (CabinetLoad & { unchanged?: boolean }) | null) : null;
    if (!next) return setLost(true);
    setLost(false);
    if (next.unchanged || writes.current !== asked) return;
    // Switched off: leave the screen.
    if (!next.view.available && next.view.status !== "concluded") return location.replace("/delegate");
    tag.current = next.tag;
    setState(next);
  }, []);

  useEffect(() => {
    const now = () => void refresh();
    const offline = () => setLost(true);
    const every = window.setInterval(now, POLL_MS);
    document.addEventListener("visibilitychange", now);
    window.addEventListener("online", now);
    window.addEventListener("offline", offline);
    return () => {
      window.clearInterval(every);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("online", now);
      window.removeEventListener("offline", offline);
    };
  }, [refresh]);

  const setDesk = useCallback(
    (desk: DelegateDesk) => {
      writes.current += 1;
      // What was held here is no longer what the tag describes.
      // The next poll brings the rest. Autosave is too frequent to fetch it all each time.
      tag.current = "";
      setState((s) => ({ ...s, desk }));
    },
    [],
  );

  const markRead = useCallback(
    (keys: string[]) => {
      if (!keys.length) return;
      writes.current += 1;
      tag.current = "";
      const read = new Set(keys);
      setState((s) => ({ ...s, notices: s.notices.map((n) => (read.has(n.key) ? { ...n, unread: false } : n)) }));
      void fetch(`${URL_}/notices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keys: keys.slice(0, 500) }) })
        .catch(() => null)
        .then(() => refresh());
    },
    [refresh],
  );

  return { ...state, lost, setDesk, markRead };
}
