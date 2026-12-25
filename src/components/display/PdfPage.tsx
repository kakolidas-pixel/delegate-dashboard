"use client";

/** Draws one page of the actual document with PDF.js. It is never rebuilt from its text. */
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PdfFraming } from "@/lib/display/scenes";
import type { Box } from "@/lib/resolution/types";

const documents = new Map<string, Promise<PDFDocumentProxy>>();
/** Tablets refuse canvases much larger than this on a side. */
const MAX_SIDE = 4096;

export function loadPdf(src: string) {
  let found = documents.get(src);
  if (!found) {
    // The legacy build runs on the older iPad browsers a committee room is likely to have.
    found = import("pdfjs-dist/legacy/build/pdf.mjs").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
      return pdfjs.getDocument({ url: src, standardFontDataUrl: "/pdfjs/standard_fonts/", cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, wasmUrl: "/pdfjs/wasm/" }).promise;
    });
    found.catch(() => documents.delete(src));
    documents.set(src, found);
  }
  return found;
}

/** The offset that puts a point of the sheet at the middle of its frame without showing past an edge. */
const held = (frame: number, sheet: number, point: number) => (sheet <= frame ? (frame - sheet) / 2 : Math.min(0, Math.max(frame - sheet, frame / 2 - point * sheet)));

export function PdfPage({ src, page, fit, zoom, x, y, marks = [], onPages }: PdfFraming & { src: string; marks?: Box[]; onPages?: (count: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0, frameWidth: 0, frameHeight: 0 });

  useEffect(() => {
    let stale = false;
    let task: { cancel: () => void; promise: Promise<void> } | undefined;
    const draw = async () => {
      try {
        const doc = await loadPdf(src);
        const source = await doc.getPage(Math.min(page, doc.numPages));
        const outer = box.current;
        const target = canvas.current;
        if (stale || !outer || !target || !outer.clientHeight) return;
        onPages?.(doc.numPages);
        const natural = source.getViewport({ scale: 1 });
        const wide = outer.clientWidth / natural.width;
        const scale = (fit === "page" ? Math.min(wide, outer.clientHeight / natural.height) : wide) * zoom;
        const [width, height] = [natural.width * scale, natural.height * scale];
        const density = Math.min(window.devicePixelRatio || 1, 2, MAX_SIDE / Math.max(width, height));
        const viewport = source.getViewport({ scale: scale * density });
        task?.cancel();
        target.width = viewport.width;
        target.height = viewport.height;
        target.style.width = `${width}px`;
        target.style.height = `${height}px`;
        setSize({ width, height, frameWidth: outer.clientWidth, frameHeight: outer.clientHeight });
        const running = source.render({ canvas: target, viewport });
        task = running;
        await running.promise;
        target.dataset.page = String(source.pageNumber);
        setFailed(false);
      } catch (error) {
        if (!stale && (error as Error).name !== "RenderingCancelledException") setFailed(true);
      }
    };
    const observer = new ResizeObserver(() => void draw());
    if (box.current) observer.observe(box.current);
    return () => {
      stale = true;
      observer.disconnect();
      task?.cancel();
    };
  }, [src, page, fit, zoom, onPages]);

  return (
    <div ref={box} className="wl-pdf" data-fit={fit}>
      <div ref={sheet} className="wl-pdf-sheet" style={{ transform: `translate(${held(size.frameWidth, size.width, x)}px, ${held(size.frameHeight, size.height, y)}px)` }}>
        <canvas ref={canvas} aria-label={`Page ${page} of the original document`} />
        {marks
          .filter((m) => m.page === page)
          .map((m, i) => (
            <i key={i} style={{ left: m.x * size.width, top: m.y * size.height, width: m.w * size.width, height: m.h * size.height }} />
          ))}
      </div>
      {failed && <p>The document could not be shown on this screen.</p>}
    </div>
  );
}
