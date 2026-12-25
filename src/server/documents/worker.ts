/**
 * Child process for one extraction: `worker.ts <input.pdf> <output.json>`.
 * Separate so that a hostile or enormous file can be stopped without touching
 * the server that runs the committee's clocks.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { readPdf, UnreadableError } from "./read-pdf";

const [input, output] = process.argv.slice(2);
try {
  const pages = await readPdf(readFileSync(input!));
  writeFileSync(output!, JSON.stringify({ pages }));
} catch (error) {
  writeFileSync(output!, JSON.stringify({ error: error instanceof UnreadableError ? error.message : "The document could not be processed." }));
  if (!(error instanceof UnreadableError)) console.error(error);
}
process.exit(0);
