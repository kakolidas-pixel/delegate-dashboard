"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import type { Hit } from "@/lib/crisis/directorate";
import { Dialog } from "../../Dialog";

export function Search({ open, onClose, onChoose }: { open: boolean; onClose: () => void; onChoose: (hit: Hit) => void }) {
  return (
    <Dialog open={open} onClose={onClose} label="Search the Directorate">
      <Body onChoose={onChoose} />
    </Dialog>
  );
}

/** Mounted only while the dialog is open, so each search starts empty. */
function Body({ onChoose }: { onChoose: (hit: Hit) => void }) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; hits: Hit[] } | null>(null);
  const [index, setIndex] = useState(0);
  const wanted = query.trim();

  useEffect(() => {
    if (wanted.length < 2) return;
    let stale = false;
    const wait = window.setTimeout(async () => {
      const response = await fetch(`/api/eb/crisis/directorate/search?q=${encodeURIComponent(wanted)}`, { cache: "no-store" }).catch(() => null);
      if (stale || !response?.ok) return;
      setResult({ query: wanted, hits: (await response.json()) as Hit[] });
      setIndex(0);
    }, 150);
    return () => {
      stale = true;
      window.clearTimeout(wait);
    };
  }, [wanted]);

  // Answers to an earlier query are never offered for this one.
  const hits = result && result.query === wanted ? result.hits : [];
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => (hits.length ? (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length : 0));
    }
    if (e.key === "Enter" && hits[index]) {
      e.preventDefault();
      onChoose(hits[index]);
    }
  };

  return (
    <div className="command">
      <label className="line">
        <span className="font-semibold">Find</span>
        <input autoFocus role="combobox" aria-label="Search records, submissions and files" aria-expanded="true" aria-controls="search-results" aria-activedescendant={hits[index] ? `hit-${index}` : undefined} value={query} placeholder="a nation, a place, a directive" onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
      </label>
      <ul id="search-results" role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto">
        {hits.map((hit, i) => (
          <li key={`${hit.type}-${hit.id}-${i}`} id={`hit-${i}`} role="option" aria-selected={i === index} className="cursor-pointer" onMouseMove={() => setIndex(i)} onClick={() => onChoose(hit)}>
            <span>{hit.title}</span>
            <span className="muted text-sm">{hit.detail}</span>
          </li>
        ))}
      </ul>
      {wanted.length >= 2 && result?.query === wanted && !hits.length && <p className="muted mb-0">Nothing matches.</p>}
      {wanted.length < 2 && <p className="muted mb-0">Type at least two characters.</p>}
    </div>
  );
}
