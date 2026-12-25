/**
 * Reads the text of a PDF with PDF.js, and reads pages that carry no text with
 * Tesseract. Runs in the worker process. Everything it needs is on disk.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import type { Line, PageText } from "../../lib/resolution/types";
import { toLines, type Item } from "./lines";

const require = createRequire(import.meta.url);

export type Limits = { maxPages: number; maxOcrPages: number };
export const LIMITS: Limits = { maxPages: 60, maxOcrPages: 30 };
const MAX_PIXELS = 8_000_000;
/** Fewer letters than this and the page is treated as an image. */
const TEXT_PAGE = 20;

export class UnreadableError extends Error {}

export async function readPdf(data: Uint8Array, limits: Limits = LIMITS): Promise<PageText[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  const task = pdfjs.getDocument({
    // PDF.js takes ownership of the buffer it is given.
    data: new Uint8Array(data),
    standardFontDataUrl: join(root, "standard_fonts") + sep,
    cMapUrl: join(root, "cmaps") + sep,
    cMapPacked: true,
    wasmUrl: join(root, "wasm") + sep,
    useSystemFonts: false,
    verbosity: 0,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (error) {
    throw new UnreadableError(
      (error as Error).name === "PasswordException" ? "The PDF is password protected." : "The PDF is damaged or is not a PDF, and could not be opened.",
    );
  }
  try {
    if (doc.numPages > limits.maxPages) throw new UnreadableError(`The PDF has ${doc.numPages} pages. The limit is ${limits.maxPages}.`);
    const pages: PageText[] = [];
    const scanned: number[] = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: Item[] = content.items.flatMap((item) => {
        if (!("str" in item)) return [];
        const m = pdfjs.Util.transform(viewport.transform, item.transform);
        return [{ text: item.str, x: m[4], baseline: m[5], width: item.width, height: Math.hypot(m[2], m[3]) }];
      });
      const lines = toLines(items, number, viewport.width, viewport.height);
      const letters = lines.reduce((n, l) => n + l.text.replace(/\s/g, "").length, 0);
      if (letters < TEXT_PAGE) scanned.push(number);
      pages.push({ number, width: viewport.width, height: viewport.height, method: lines.length ? "text" : "empty", lines });
    }
    if (scanned.length) await ocr(doc, scanned.slice(0, limits.maxOcrPages), pages);
    if (!pages.some((p) => p.lines.length)) throw new UnreadableError("No text could be read from any page, with or without OCR.");
    return pages;
  } finally {
    await task.destroy();
  }
}

async function ocr(doc: import("pdfjs-dist").PDFDocumentProxy, numbers: number[], pages: PageText[]) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { createWorker } = await import("tesseract.js");
  const cache = join(tmpdir(), "secretariat-ocr");
  mkdirSync(cache, { recursive: true });
  const worker = await createWorker("eng", 1, {
    langPath: join(dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int"),
    cachePath: cache,
    cacheMethod: "none",
  });
  try {
    for (const number of numbers) {
      const page = await doc.getPage(number);
      const natural = page.getViewport({ scale: 1 });
      const scale = Math.min(250 / 72, Math.sqrt(MAX_PIXELS / (natural.width * natural.height)));
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise;
      const { data } = await worker.recognize(canvas.toBuffer("image/png"), {}, { blocks: true });
      const lines: Line[] = (data.blocks ?? [])
        .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
        .filter((l) => l.text.trim())
        .map((l) => ({
          page: number,
          text: l.text.replace(/\s+/g, " ").trim(),
          x: l.bbox.x0 / canvas.width,
          y: l.bbox.y0 / canvas.height,
          w: (l.bbox.x1 - l.bbox.x0) / canvas.width,
          h: (l.bbox.y1 - l.bbox.y0) / canvas.height,
          confidence: Math.round(l.confidence),
        }));
      const target = pages[number - 1]!;
      // A page with a little real text and nothing more in the image keeps its real text.
      if (lines.length > target.lines.length) Object.assign(target, { method: "ocr", lines });
    }
  } finally {
    await worker.terminate();
  }
}
