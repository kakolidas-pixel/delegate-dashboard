"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

type Fullscreenable = HTMLElement & { webkitRequestFullscreen?: () => void };
type FullscreenDocument = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };

const none = () => () => {};
const supported = () => {
  const root = document.documentElement as Fullscreenable;
  return !!(root.requestFullscreen || root.webkitRequestFullscreen);
};

function toggle() {
  const doc = document as FullscreenDocument;
  const root = document.documentElement as Fullscreenable;
  if (doc.fullscreenElement ?? doc.webkitFullscreenElement) {
    if (doc.exitFullscreen) void doc.exitFullscreen();
    else doc.webkitExitFullscreen?.();
  } else if (root.requestFullscreen) void root.requestFullscreen();
  else root.webkitRequestFullscreen?.();
}

/** Offered only where the browser can do it (not on iPhone). Hides after four seconds of stillness. */
export function FullScreenControl() {
  const available = useSyncExternalStore(none, supported, () => false);
  const [full, setFull] = useState(false);
  // Hidden until the screen is touched or the mouse moves, so it never sits on the scene.
  const [idle, setIdle] = useState(true);

  useEffect(() => {
    let timer: number | undefined;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), 4000);
    };
    const onChange = () => {
      const doc = document as FullscreenDocument;
      setFull(!!(doc.fullscreenElement ?? doc.webkitFullscreenElement));
      wake();
    };
    const onKey = (e: KeyboardEvent) => {
      wake();
      if (e.key === "f" && !e.metaKey && !e.ctrlKey) toggle();
    };
    const events = ["pointermove", "pointerdown", "focusin"] as const;
    events.forEach((name) => window.addEventListener(name, wake));
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, wake));
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);

  if (!available) return null;
  return (
    <button type="button" className="btn quiet fullscreen-control" data-idle={idle || undefined} onClick={toggle}>
      {full ? "Leave full screen" : "Full screen"}
    </button>
  );
}
