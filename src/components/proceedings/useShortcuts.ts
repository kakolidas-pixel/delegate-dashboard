"use client";

import { useEffect, useRef } from "react";

const TYPING = "input, textarea, select, [contenteditable=true], [role=combobox]";

/**
 * Single-key shortcuts for the screen in front of the Board. Silent while
 * someone is typing, while a dialog is open, with a modifier held, and on key
 * repeat, so a held key cannot act twice.
 */
export function useShortcuts(keys: Record<string, (() => void) | undefined>) {
  const current = useRef(keys);
  useEffect(() => {
    current.current = keys;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.closest(TYPING) || document.querySelector("dialog[open]")) return;
      // A focused control keeps its own meaning for Space and Enter.
      if ((e.key === " " || e.key === "Enter") && target.closest("button, a, summary")) return;
      const action = current.current[e.key === " " ? "space" : e.key.toLowerCase()];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
