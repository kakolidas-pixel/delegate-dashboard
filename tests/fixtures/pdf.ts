/** Small PDFs made on the spot: typed pages, or pictures of typed pages. All text is invented. */
import { createCanvas } from "@napi-rs/canvas";

/** A line, or a line with its left margin and size in points. */
export type FixtureLine = string | { text: string; x?: number; size?: number };

const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");

function assemble(objects: (string | Buffer)[]): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  let length = parts[0]!.length;
  const offsets = objects.map((body, i) => {
    const at = length;
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1"), Buffer.from("\nendobj\n")]);
    parts.push(chunk);
    length += chunk.length;
    return at;
  });
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}

const layout = (lines: FixtureLine[]) =>
  lines.map((line, n) => {
    const l = typeof line === "string" ? { text: line } : line;
    return { text: l.text, x: l.x ?? 72, y: 770 - n * 24, size: l.size ?? 12 };
  });

export function textPdf(pages: FixtureLine[][]): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>",
  ];
  pages.forEach((lines, i) => {
    const stream = layout(lines)
      .filter((l) => l.text)
      .map((l) => `BT /F1 ${l.size} Tf ${l.x} ${l.y} Td (${esc(l.text)}) Tj ET`)
      .join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });
  return assemble(objects);
}

/** Each page is one JPEG, as a scanner produces: there is no text in the file at all. */
export function scannedPdf(pages: FixtureLine[][]): Buffer {
  const scale = 3;
  const objects: (string | Buffer)[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`,
  ];
  pages.forEach((lines, i) => {
    const canvas = createCanvas(595 * scale, 842 * scale);
    const c = canvas.getContext("2d");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = "#000";
    for (const l of layout(lines)) {
      c.font = `${l.size * scale}px serif`;
      c.fillText(l.text, l.x * scale, (842 - l.y) * scale);
    }
    const jpeg = canvas.toBuffer("image/jpeg", 92);
    const draw = "q 595 0 0 842 0 0 cm /Im0 Do Q";
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${5 + i * 3} 0 R >> >> /Contents ${4 + i * 3} 0 R >>`);
    objects.push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    objects.push(
      Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
        jpeg,
        Buffer.from("\nendstream"),
      ]),
    );
  });
  return assemble(objects);
}

/** A well-formed draft using the demonstration roster: 14 signatories, enough for 42 present. */
export const SIGNATORIES = "Belcarra, Brisova, Calvora, Castellan Isles, Corvath, Dalmar, Elsinar, Estrava, Falmouth Reach, Ferrovia, Galdora, Halvard, Illyra, Iskavia";
export const DRAFT: FixtureLine[][] = [
  [
    { text: "Transparency of dual-use satellites", size: 20 },
    "Committee: Disarmament and International Security Committee",
    "Main submitter: Aldmere",
    "Co-submitters: Basmora, Dorvenne",
    "Signatories: Belcarra, Brisova, Calvora, Castellan Isles, Corvath, Dalmar,",
    { text: "Elsinar, Estrava, Falmouth Reach, Ferrovia, Galdora, Halvard,", x: 90 },
    { text: "Illyra, Iskavia", x: 90 },
    "",
    "The General Assembly,",
    "",
    "Recalling the peaceful uses of outer space,",
    "Noting with concern that commercial satellites may serve military",
    "ends,",
    "",
    "1. Invites Member States to notify the Register of any commercial",
    { text: "satellite capable of military use;", x: 90 },
    "2. Encourages operators to publish:",
    { text: "(a) the orbital parameters of their constellations;", x: 100 },
    { text: "(b) the identity of government customers, including:", x: 100 },
    { text: "(i) armed forces;", x: 128 },
    { text: "(ii) intelligence services;", x: 128 },
    "3. Requests the Secretary-General to report annually on the state",
  ],
  [{ text: "of notification, without prejudice to national security;", x: 90 }, "4. Decides to remain seized of the matter."],
];
