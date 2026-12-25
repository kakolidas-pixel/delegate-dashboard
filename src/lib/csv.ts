/** RFC 4180 parsing: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') field += source[++i]!;
      else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && source[i + 1] === "\n") i++;
      rows.push([...row, field]);
      row = [];
      field = "";
    } else field += c;
  }
  if (quoted) throw new Error("The file ends inside a quoted field.");
  if (field !== "" || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export type RosterRow = { code: string; name: string; fullName: string; voting: boolean; position: number | null };

const YES = ["", "yes", "y", "true", "1", "voting", "member"];
const NO = ["no", "n", "false", "0", "observer"];

/** Header row required: code, name; optional full_name, voting, position. All rows are valid or none are used. */
export function parseRoster(text: string): { rows: RosterRow[]; errors: string[] } {
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch (error) {
    return { rows: [], errors: [(error as Error).message] };
  }
  const [header = [], ...body] = table;
  const columns = header.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const at = (r: string[], key: string) => (r[columns.indexOf(key)] ?? "").trim();
  if (!columns.includes("code") || !columns.includes("name")) return { rows: [], errors: ["The first line must name the columns, including code and name."] };

  const rows: RosterRow[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  body.forEach((r, i) => {
    const line = `Line ${i + 2}`;
    const code = at(r, "code").toUpperCase();
    const name = at(r, "name");
    const voting = at(r, "voting").toLowerCase();
    const position = at(r, "position");
    if (!/^[A-Z0-9]{2,6}$/.test(code)) errors.push(`${line}: code must be 2 to 6 letters or digits.`);
    else if (seen.has(code)) errors.push(`${line}: code ${code} appears twice.`);
    if (!name || name.length > 80) errors.push(`${line}: name is missing or longer than 80 characters.`);
    if (!YES.includes(voting) && !NO.includes(voting)) errors.push(`${line}: voting must be yes or no.`);
    if (position && !/^\d{1,4}$/.test(position)) errors.push(`${line}: position must be a whole number.`);
    seen.add(code);
    rows.push({ code, name, fullName: at(r, "full_name").slice(0, 160) || name, voting: !NO.includes(voting), position: position ? Number(position) : null });
  });
  if (!body.length) errors.push("The file has no delegations.");
  if (body.length > 300) errors.push("More than 300 rows. Check that this is the roster.");
  return errors.length ? { rows: [], errors } : { rows, errors };
}
