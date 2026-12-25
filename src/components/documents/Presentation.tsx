"use client";

/** Putting the original on the wall, and keeping the wall with the Board's reading of it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { SceneParams, type PdfFraming } from "@/lib/display/scenes";
import type { Box } from "@/lib/resolution/types";
import { useDisplay } from "../production/DisplayProvider";
import { BlankControl } from "../production/Monitor";
import { Button } from "../ui";

export function usePresentation(documentId: number) {
  const { status, problem, run } = useDisplay();
  const manual = status?.state.manual;
  const live = !status?.state.blank && manual?.scene === "original_pdf" && manual.params.documentId === documentId;
  const [follow, setFollow] = useState(true);
  const [clock, setClock] = useState(false);
  const framing = useRef<PdfFraming>({ page: 1, fit: "width", zoom: 1, x: 0.5, y: 0 });
  const timer = useRef<number | undefined>(undefined);

  const send = useCallback(() => void run({ type: "view", documentId, ...framing.current }), [run, documentId]);
  const onFraming = useCallback(
    (next: PdfFraming) => {
      framing.current = next;
      if (!live || !follow) return;
      // Scrolling reports continuously; the wall needs only where it came to.
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(send, 150);
    },
    [live, follow, send],
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const take = (withClock = clock) => void run({ type: "take", request: { scene: "original_pdf", params: SceneParams.parse({ documentId, ...framing.current, clock: withClock }) } });

  return {
    live,
    follow,
    clock,
    problem,
    onFraming,
    take: () => take(),
    setFollow: (value: boolean) => {
      setFollow(value);
      if (value && live) send();
    },
    setClock: (value: boolean) => {
      setClock(value);
      if (live) take(value);
    },
    highlight: (target: { clauseId?: string; region?: Box }) => void run({ type: "highlight", documentId, ...target }),
    stop: () => void run({ type: "auto" }),
  };
}

export function PresentationBar({ presentation: p, clauseId, drawing, setDrawing }: { presentation: ReturnType<typeof usePresentation>; clauseId: string | null; drawing: boolean; setDrawing: (v: boolean) => void }) {
  return (
    <div className="row presentation" role="group" aria-label="Chamber Display">
      {p.live ? (
        <>
          <b data-testid="on-wall">On the wall.</b>
          <label className="check">
            <input type="checkbox" checked={p.follow} onChange={(e) => p.setFollow(e.target.checked)} />
            Wall follows my view
          </label>
          <Button variant="quiet" disabled={!clauseId} onClick={() => p.highlight({ clauseId: clauseId! })}>
            Highlight the selected clause
          </Button>
          <Button variant="quiet" aria-pressed={drawing} onClick={() => setDrawing(!drawing)}>
            Highlight a region
          </Button>
          <Button variant="quiet" onClick={() => p.highlight({})}>
            Clear highlight
          </Button>
          <Button variant="quiet" onClick={p.stop}>
            Take it down
          </Button>
        </>
      ) : (
        <Button variant="live" onClick={p.take}>
          Show the original on the wall
        </Button>
      )}
      <label className="check">
        <input type="checkbox" checked={p.clock} onChange={(e) => p.setClock(e.target.checked)} />
        Speaker and clock
      </label>
      <BlankControl />
      {p.problem && <p role="alert">{p.problem}</p>}
    </div>
  );
}
