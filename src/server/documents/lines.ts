/** PDF.js text items gathered into lines, in reading order, in page fractions. */
import type { Line } from "../../lib/resolution/types";

export type Item = { text: string; x: number; baseline: number; width: number; height: number };

const unit = (n: number) => Math.min(1, Math.max(0, Math.round(n * 10000) / 10000));

export function toLines(items: Item[], page: number, width: number, height: number): Line[] {
  const rows: Item[][] = [];
  for (const item of items.filter((i) => i.text.trim()).sort((a, b) => a.baseline - b.baseline || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(item.baseline - row[0]!.baseline) < Math.max(item.height, row[0]!.height) * 0.45) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let text = "";
    let end = row[0]!.x;
    for (const item of row) {
      if (text && item.x - end > item.height * 0.2 && !/\s$/.test(text) && !/^\s/.test(item.text)) text += " ";
      text += item.text;
      end = item.x + item.width;
    }
    const tall = Math.max(...row.map((i) => i.height));
    const x = row[0]!.x;
    const top = row[0]!.baseline - tall * 0.85;
    return {
      page,
      text: text.replace(/\s+/g, " ").trim(),
      x: unit(x / width),
      y: unit(top / height),
      w: unit((end - x) / width),
      h: unit((tall * 1.1) / height),
    };
  });
}
