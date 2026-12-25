"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type KeyboardEvent } from "react";
import { SECTIONS } from "@/lib/sections";
import { useOfferedCommands } from "./crisis/shell/palette";
import { Dialog } from "./Dialog";
import { Gavel } from "./Gavel";
import { useCommands, type Spoken } from "./proceedings/useCommands";
import { useDisplayCommands } from "./production/DisplayProvider";

/** "The Chair ..." finishes the sentence. Actions that are not allowed stay listed, with the reason. */
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState<Spoken | null>(null);
  const here = useOfferedCommands();
  const proceedings = [...useCommands(query), ...useDisplayCommands()];
  // In the Directorate its own sentences come first.
  const spoken = [...here, ...proceedings];
  const all: Spoken[] = [...spoken, ...SECTIONS.map((s) => ({ text: `turns to ${s.label}`, run: () => router.push(s.href) }))];
  const needle = query.trim().toLowerCase();
  const matches = all.filter((c) => c.text.toLowerCase().includes(needle));
  // What can be said comes first, so Enter never lands on a refusal by accident.
  const found = [...matches.filter((c) => c.run), ...matches.filter((c) => !c.run)];

  const show = () => {
    setQuery("");
    setIndex(0);
    setPending(null);
    setOpen(true);
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuery("");
        setIndex(0);
        setPending(null);
        setOpen((was) => !was);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const run = (command: Spoken | undefined) => {
    if (!command?.run) return;
    if (command.gavel) return setPending(command);
    setOpen(false);
    command.run();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => (found.length ? (i + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length : 0));
    }
    if (e.key === "Enter") {
      e.preventDefault();
      run(found[index]);
    }
  };

  return (
    <>
      <button type="button" className="command-trigger" onClick={show} aria-haspopup="dialog">
        <b>The Chair</b>
        <span className="muted">turns to, opens, recognizes</span>
        <span className="key ml-auto">Ctrl K</span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} label="Command line">
        <div className="command">
          <label className="line">
            <span className="font-semibold">The Chair</span>
            <input
              autoFocus
              role="combobox"
              aria-label="Command"
              aria-expanded="true"
              aria-controls="command-list"
              aria-activedescendant={found[index] ? `command-${index}` : undefined}
              value={query}
              placeholder="turns to"
              onChange={(e) => {
                setQuery(e.target.value);
                setIndex(0);
              }}
              onKeyDown={onKeyDown}
            />
          </label>
          {pending && (
            <div className="row mt-3">
              <span>The Chair {pending.text}.</span>
              <Gavel
                label={pending.gavel!}
                onConfirm={() => {
                  setOpen(false);
                  pending.run!();
                }}
              />
            </div>
          )}
          <ul id="command-list" role="listbox" aria-label="Commands" className="max-h-[50vh] overflow-y-auto">
            {found.map((command, i) => (
              <li
                key={command.text}
                id={`command-${i}`}
                role="option"
                aria-selected={i === index}
                aria-disabled={!command.run}
                className="cursor-pointer"
                onMouseMove={() => setIndex(i)}
                onClick={() => run(command)}
              >
                <span>{command.text}</span>
                {command.reason && <span className="muted text-sm">{command.reason}</span>}
              </li>
            ))}
          </ul>
          {!found.length && <p className="muted mb-0">No command matches.</p>}
        </div>
      </Dialog>
    </>
  );
}
