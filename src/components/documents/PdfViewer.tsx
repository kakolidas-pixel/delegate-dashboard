"use client";

/**
 * The Board's reading of the original: pages, fit, zoom, pan, marks. It reports
 * where it is looking, so the wall can follow.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { PDF_FITS, type PdfFit, type PdfFraming } from "@/lib/display/scenes";
import type { Box } from "@/lib/resolution/types";
import { loadPdf } from "../display/PdfPage";
import { Button } from "../ui";

type Props = {
  src: string;
  /** Places to outline, and to bring into view when they change. */
  marks: Box[];
  onFraming?: (framing: PdfFraming) => void;
  /** A click on the page, in page fractions. */
  onPick?: (page: number, x: number, y: number) => void;
  /** Set while the Board is drawing a region to highlight. */
  onRegion?: (region: Box) => void;
};

export function PdfViewer({ src, marks, onFraming, onPick, onRegion }: Props) {
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [fit, setFit] = useState<PdfFit>("width");
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const grip = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);

  // A new mark turns to its page, decided while rendering so that no stale page is drawn.
  const key = JSON.stringify(marks);
  const [shown, setShown] = useState(key);
  if (shown !== key) {
    setShown(key);
    if (marks[0]) setPage(marks[0].page);
  }

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setFrame({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let stale = false;
    let task: { cancel: () => void; promise: Promise<void> } | undefined;
    void (async () => {
      try {
        const doc = await loadPdf(src);
        const source = await doc.getPage(Math.min(page, doc.numPages));
        const target = canvas.current;
        if (stale || !target || !frame.width) return;
        setPages(doc.numPages);
        const natural = source.getViewport({ scale: 1 });
        const wide = (frame.width - 2) / natural.width;
        const scale = (fit === "page" ? Math.min(wide, (frame.height - 2) / natural.height) : wide) * zoom;
        const density = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(natural.width * scale, natural.height * scale));
        const viewport = source.getViewport({ scale: scale * density });
        target.width = viewport.width;
        target.height = viewport.height;
        setSize({ width: natural.width * scale, height: natural.height * scale });
        const running = source.render({ canvas: target, viewport });
        task = running;
        await running.promise;
        target.dataset.page = String(source.pageNumber);
        setFailed(false);
      } catch (error) {
        if (!stale && (error as Error).name !== "RenderingCancelledException") setFailed(true);
      }
    })();
    return () => {
      stale = true;
      task?.cancel();
    };
  }, [src, page, fit, zoom, frame]);

  const report = useCallback(() => {
    const el = scroller.current;
    if (!el || !size.width || !onFraming) return;
    const centre = (scroll: number, view: number, whole: number) => (whole <= view ? 0.5 : Math.min(1, (scroll + view / 2) / whole));
    onFraming({ page, fit, zoom, x: centre(el.scrollLeft, el.clientWidth, size.width), y: centre(el.scrollTop, el.clientHeight, size.height) });
  }, [onFraming, page, fit, zoom, size]);
  useEffect(report, [report]);

  // Bring the first mark on this page into view.
  useEffect(() => {
    const mark = (JSON.parse(key) as Box[]).find((m) => m.page === page);
    const el = scroller.current;
    if (mark && el && size.height) el.scrollTo({ top: mark.y * size.height - el.clientHeight / 3, left: mark.x * size.width - 16 });
  }, [key, page, size]);

  const at = (event: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const unit = (n: number) => Math.min(1, Math.max(0, n));
    return { x: unit((event.clientX - r.left) / r.width), y: unit((event.clientY - r.top) / r.height) };
  };
  const down = (event: React.PointerEvent) => {
    if (onRegion) {
      const p = at(event);
      setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    } else {
      const el = scroller.current!;
      grip.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: React.PointerEvent) => {
    if (drag) {
      const p = at(event);
      return setDrag({ ...drag, x1: p.x, y1: p.y });
    }
    const g = grip.current;
    if (!g) return;
    const [dx, dy] = [event.clientX - g.x, event.clientY - g.y];
    g.moved ||= Math.hypot(dx, dy) > 4;
    scroller.current!.scrollTo({ left: g.left - dx, top: g.top - dy });
  };
  const up = (event: React.PointerEvent) => {
    if (drag) {
      const region = { page, x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
      setDrag(null);
      if (region.w > 0.01 && region.h > 0.005) onRegion?.(region);
    } else if (grip.current && !grip.current.moved) {
      const p = at(event);
      onPick?.(page, p.x, p.y);
    }
    grip.current = null;
  };

  const outline = (m: { x: number; y: number; w: number; h: number }, i: number | string) => (
    <i key={i} style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }} />
  );

  return (
    <div className="viewer">
      <div className="row viewer-bar" role="toolbar" aria-label="Original document controls">
        <Button variant="quiet" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">
          ‹
        </Button>
        <span data-testid="page-count">
          Page {page} of {pages}
        </span>
        <Button variant="quiet" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page">
          ›
        </Button>
        {Object.entries(PDF_FITS).map(([value, label]) => (
          <Button
            key={value}
            variant="quiet"
            aria-pressed={fit === value}
            onClick={() => {
              setFit(value as PdfFit);
              setZoom(1);
            }}
          >
            {label}
          </Button>
        ))}
        <Button variant="quiet" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom / 1.25))} aria-label="Zoom out">
          −
        </Button>
        <span>{Math.round(zoom * 100)}%</span>
        <Button variant="quiet" disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, zoom * 1.25))} aria-label="Zoom in">
          +
        </Button>
      </div>
      <div ref={scroller} className="viewer-scroll" tabIndex={0} aria-label="Original document. Scroll or drag to move." onScroll={report}>
        <div className="viewer-sheet" style={{ width: size.width, height: size.height }} data-drawing={onRegion ? "" : undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up}>
          <canvas ref={canvas} aria-label={`Page ${page} of the original document`} />
          {marks.filter((m) => m.page === page).map(outline)}
          {drag && outline({ x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) }, "drag")}
        </div>
        {failed && <p role="alert">The original could not be shown. Download it instead.</p>}
      </div>
    </div>
  );
}
