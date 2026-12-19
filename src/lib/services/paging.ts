import { isUuid } from "./types";

/**
 * Keyset pagination, newest first, on (timestamp, id), or on several sort columns then id (Jobs
 * by fit or pay). Equal values are ordered by the next column and finally by id, so no row is
 * skipped or repeated between pages, and pages stay stable as rows are added.
 */
export type Cursor = { t: string; id: string };
export type PageDir = "older" | "newer";
export type Page<T> = { rows: T[]; older: string | null; newer: string | null };

export function encodeCursor(c: Cursor | { values: string[]; id: string }): string {
  const values = "t" in c ? [c.t] : c.values;
  return Buffer.from([...values, c.id].join("|")).toString("base64url");
}

/** A sort value from a cursor: a whole number or a timestamp, and nothing that could change the filter. */
const VALUE = /^(-?\d{1,15}|\d{4}-\d{2}-\d{2}[T ][0-9:.+Z-]{2,32})$/;

/** The values and id in a cursor made for `count` sort columns, or null for anything else. */
export function decodeCursorValues(s: unknown, count = 1): { values: string[]; id: string } | null {
  if (typeof s !== "string" || s.length > 300) return null;
  const parts = Buffer.from(s, "base64url").toString("utf8").split("|");
  const id = parts.pop();
  if (parts.length !== count || !isUuid(id)) return null;
  if (!parts.every((v) => VALUE.test(v) && (/^-?\d+$/.test(v) || !Number.isNaN(Date.parse(v))))) return null;
  return { values: parts, id: id! };
}

export function decodeCursor(s: unknown): Cursor | null {
  const c = decodeCursorValues(s, 1);
  return c && !/^-?\d+$/.test(c.values[0]) ? { t: c.values[0], id: c.id } : null;
}

/**
 * PostgREST filter for rows strictly beyond the cursor, in the order of `cols` then id:
 * a < x, or a = x and (b < y, or b = y and id < z).
 */
export function beyond(cols: string[], values: string[], id: string, dir: PageDir): string {
  const op = dir === "older" ? "lt" : "gt";
  const from = (i: number): string => {
    if (i === cols.length) return `id.${op}.${id}`;
    const [c, v] = [cols[i], `"${values[i]}"`];
    return `${c}.${op}.${v},and(${c}.eq.${v},${i + 1 === cols.length ? from(i + 1) : `or(${from(i + 1)})`})`;
  };
  return from(0);
}

type Run<T> = (q: { or: string | null; ascending: boolean; limit: number }) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Fetch one page. `run` applies the filter, ordering by (each of `col`, then id) in the given
 * direction, and the limit. `cursor` comes from a previous page's `older` or `newer` value.
 */
export async function keysetPage<T extends { id: string }>(col: (keyof T & string) | (keyof T & string)[], size: number, cursorParam: unknown, dirParam: unknown, run: Run<T>, what: string): Promise<Page<T>> {
  const cols = Array.isArray(col) ? col : [col];
  const cursor = decodeCursorValues(cursorParam, cols.length);
  const dir: PageDir = cursor && dirParam === "newer" ? "newer" : "older";
  const res = await run({ or: cursor ? beyond(cols, cursor.values, cursor.id, dir) : null, ascending: dir === "newer", limit: size + 1 });
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  const fetched = res.data ?? [];
  const more = fetched.length > size;
  const rows = fetched.slice(0, size);
  if (dir === "newer") rows.reverse();
  const at = (r: T | undefined) => (r ? encodeCursor({ values: cols.map((c) => String(r[c])), id: r.id }) : null);
  return {
    rows,
    older: dir === "older" ? (more ? at(rows[rows.length - 1]) : null) : at(rows[rows.length - 1]),
    newer: dir === "newer" ? (more ? at(rows[0]) : null) : cursor ? at(rows[0]) : null,
  };
}
