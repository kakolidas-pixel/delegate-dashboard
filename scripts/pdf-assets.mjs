/** Puts the fonts, character maps and decoders PDF.js needs where the browser can fetch them locally. */
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("public/pdfjs", { recursive: true });
for (const name of ["standard_fonts", "cmaps", "wasm"]) cpSync(`node_modules/pdfjs-dist/${name}`, `public/pdfjs/${name}`, { recursive: true });
