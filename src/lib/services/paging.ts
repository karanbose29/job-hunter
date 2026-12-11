import { isUuid } from "./types";

/**
 * Keyset pagination, newest first, on (timestamp, id). Equal timestamps are ordered by id, so
 * no row is skipped or repeated between pages, and pages stay stable as rows are added.
 */
export type Cursor = { t: string; id: string };
export type PageDir = "older" | "newer";
export type Page<T> = { rows: T[]; older: string | null; newer: string | null };

export function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.t}|${c.id}`).toString("base64url");
}

export function decodeCursor(s: unknown): Cursor | null {
  if (typeof s !== "string" || s.length > 200) return null;
  const [t, id] = Buffer.from(s, "base64url").toString("utf8").split("|");
  if (!isUuid(id) || !t || Number.isNaN(Date.parse(t))) return null;
  return { t, id };
}

/** PostgREST filter for rows strictly older (or newer) than the cursor on `col`, id as tie-break. */
function beyond(col: string, c: Cursor, dir: PageDir) {
  const op = dir === "older" ? "lt" : "gt";
  return `${col}.${op}."${c.t}",and(${col}.eq."${c.t}",id.${op}.${c.id})`;
}

type Run<T> = (q: { or: string | null; ascending: boolean; limit: number }) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Fetch one page. `run` applies the filter, ordering by (col, id) in the given direction, and the limit.
 * `cursor` comes from a previous page's `older` or `newer` value.
 */
export async function keysetPage<T extends { id: string }>(col: keyof T & string, size: number, cursorParam: unknown, dirParam: unknown, run: Run<T>, what: string): Promise<Page<T>> {
  const cursor = decodeCursor(cursorParam);
  const dir: PageDir = cursor && dirParam === "newer" ? "newer" : "older";
  const res = await run({ or: cursor ? beyond(col, cursor, dir) : null, ascending: dir === "newer", limit: size + 1 });
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  const fetched = res.data ?? [];
  const more = fetched.length > size;
  const rows = fetched.slice(0, size);
  if (dir === "newer") rows.reverse();
  const at = (r: T | undefined) => (r ? encodeCursor({ t: String(r[col]), id: r.id }) : null);
  return {
    rows,
    older: dir === "older" ? (more ? at(rows[rows.length - 1]) : null) : at(rows[rows.length - 1]),
    newer: dir === "newer" ? (more ? at(rows[0]) : null) : cursor ? at(rows[0]) : null,
  };
}
