/** Writes the clearly marked sample document used by the Original document scene. */
import { mkdirSync, writeFileSync } from "node:fs";

const pages = [
  ["Transparency of dual-use satellites", "DISEC/1/1", "", "Main submitter: Aldmere", "Co-submitters: Basmora, Dorvenne", "",
    "The General Assembly,", "", "Recalling the peaceful uses of outer space,", "", "Noting that commercial satellites may serve military ends,", "",
    "1. Invites Member States to notify the Register of any", "    commercial satellite capable of military use;"],
  ["2. Encourages operators to publish the orbital parameters", "    of their constellations;", "", "3. Requests the Secretary-General to report annually on",
    "    the state of notification;", "", "4. Calls upon Member States to consult before interfering", "    with a commercial satellite;"],
  ["5. Decides to remain seized of the matter.", "", "End of sample document."],
];
const esc = (s) => s.replace(/[\\()]/g, "\\$&");
const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
  "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>",
];
pages.forEach((lines, i) => {
  const stream = [
    "BT /F1 11 Tf 72 800 Td (SAMPLE DOCUMENT. Invented text. Not a submitted resolution.) Tj ET",
    ...lines.map((line, n) => `BT /F1 ${i === 0 && n === 0 ? 22 : 15} Tf 72 ${750 - n * 26} Td (${esc(line)}) Tj ET`),
    `BT /F1 11 Tf 280 40 Td (Page ${i + 1} of ${pages.length}) Tj ET`,
  ].join("\n");
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
  objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
});
let out = "%PDF-1.4\n";
const offsets = objects.map((body, i) => {
  const at = Buffer.byteLength(out);
  out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  return at;
});
const xref = Buffer.byteLength(out);
out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
mkdirSync("public/fixtures", { recursive: true });
writeFileSync("public/fixtures/sample-resolution.pdf", out);
