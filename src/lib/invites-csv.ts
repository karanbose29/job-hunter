/**
 * Reads a CSV of people to invite, in the browser: Google Sheets, Excel, Google Contacts or a
 * LinkedIn connections export. Finds the column of email addresses (by its values, so the header
 * can be anything) and, if there is one, a first name or name column. Nothing is uploaded.
 */
export const MAX_CSV_BYTES = 2_000_000;
const MAX_ROWS = 20_000;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** RFC 4180 CSV: quoted fields, doubled quotes, commas, semicolons or tabs, any line ending. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t"].reduce((best, s) => (firstLine.split(s).length > firstLine.split(best).length ? s : best), ",");
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
      if (rows.length >= MAX_ROWS) return rows;
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const clean = (s: string | undefined) => (s ?? "").trim().replace(/^<|>$/g, "");

/** A first name from a name cell: its first word, if it looks like a name. */
export function firstNameOf(value: string | undefined): string {
  const w = clean(value).split(/\s+/)[0] ?? "";
  return w.length <= 40 && /^\p{L}[\p{L}\p{M} .'-]*$/u.test(w) ? w : "";
}

export type CsvInvitees = { people: { email: string; firstName: string }[]; skipped: number; names: boolean };

/** The people to invite in a parsed CSV, in file order, with repeats and non-emails dropped. */
export function invitees(rows: string[][]): CsvInvitees | null {
  const width = Math.max(0, ...rows.map((r) => r.length));
  let col = -1, best = 0;
  for (let c = 0; c < width; c++) {
    const n = rows.reduce((k, r) => k + (EMAIL_RE.test(clean(r[c])) ? 1 : 0), 0);
    if (n > best) { best = n; col = c; }
  }
  if (col < 0) return null;
  // The header is the nearest row above the first email address (LinkedIn exports start with notes).
  const firstData = rows.findIndex((r) => EMAIL_RE.test(clean(r[col])));
  const header = firstData > 0 ? rows[firstData - 1].map((h) => h.trim().toLowerCase()) : [];
  const find = (re: RegExp) => header.findIndex((h) => re.test(h));
  let nameCol = find(/^(first[ _-]?name|given[ _-]?name|first)$/);
  if (nameCol < 0) nameCol = find(/^(name|full[ _-]?name|display[ _-]?name|contact[ _-]?name)$/);
  const seen = new Set<string>();
  const people: CsvInvitees["people"] = [];
  let skipped = 0;
  for (const r of rows.slice(Math.max(firstData, 0))) {
    const email = clean(r[col]).toLowerCase();
    if (!email) continue;
    if (!EMAIL_RE.test(email) || email.length > 254) { skipped++; continue; }
    if (seen.has(email)) continue;
    seen.add(email);
    people.push({ email, firstName: nameCol >= 0 ? firstNameOf(r[nameCol]) : "" });
  }
  return { people, skipped, names: nameCol >= 0 };
}
