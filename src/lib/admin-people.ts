/**
 * The /admin people table: its filters, page sizes and sort, read from and written to the page link,
 * so a filtered view survives back, refresh and bookmarks. Pure: used on the server and in the browser.
 * The database reads the same filter (migration 20261231100000_admin_console.sql: admin_people).
 */

export const PER_PAGES = [25, 50, 100] as const;
export type PerPage = (typeof PER_PAGES)[number];
export const SORTS = { joined: "Newest first", oldest: "Oldest first", seen: "Last signed in", runs: "Most runs used" } as const;
export type Sort = keyof typeof SORTS;
export const EXP_BANDS = { "0-2": "0–2 years", "3-5": "3–5 years", "6-10": "6–10 years", "10+": "10+ years", none: "Not given" } as const;
/** Real candidates, or the accounts an admin marked as test accounts (accounts.is_test). */
export const KINDS = { real: "Real accounts", test: "Test accounts" } as const;
export const ACTIVITY = { recent: "Signed in, last 7 days", ai: "Used AI this month", credits: "Has extra credits", no_cv: "No CV yet" } as const;
/** "-" in a filter means "has none" (no folder, no join link...). Folders are stored as accounts.admin_batch. */
export const NONE = "-";
/** Over this many people, a bulk change asks for the number to be typed. */
export const TYPE_ABOVE = 50;
/** The most people one bulk Move to bin may take; it never applies to "all matching". */
export const BIN_MAX = 50;
export const BATCH_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;

export type Filter = { q?: string; batch?: string; source?: string; loc?: string; exp?: keyof typeof EXP_BANDS; role?: string; act?: keyof typeof ACTIVITY; kind?: keyof typeof KINDS };
export type View = { filter: Filter; sort: Sort; page: number; per: PerPage };
type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim().slice(0, 100) : "");
const pick = <T extends string>(v: string, keys: Record<T, unknown>): T | undefined => (v in keys ? (v as T) : undefined);

/** The view a page link asks for; anything unknown falls back to the default. */
export function readView(sp: Params): View {
  const filter: Filter = {};
  for (const k of ["q", "batch", "source", "loc", "role"] as const) {
    const v = one(sp[k]);
    if (v) filter[k] = v;
  }
  const exp = pick(one(sp.exp), EXP_BANDS);
  if (exp) filter.exp = exp;
  const act = pick(one(sp.act), ACTIVITY);
  if (act) filter.act = act;
  const kind = pick(one(sp.kind), KINDS);
  if (kind) filter.kind = kind;
  const per = Number(one(sp.per));
  const page = Math.floor(Number(one(sp.page)));
  return {
    filter,
    sort: pick(one(sp.sort), SORTS) ?? "joined",
    page: Number.isFinite(page) && page >= 1 ? Math.min(page, 10000) : 1,
    per: (PER_PAGES as readonly number[]).includes(per) ? (per as PerPage) : 50,
  };
}

/** The link for a view on the Users tab. Defaults are left out; `extra` adds or removes (null) other keys. */
export function viewHref(v: View, extra: Record<string, string | null> = {}): string {
  const q = new URLSearchParams();
  for (const [k, val] of Object.entries(v.filter)) if (val) q.set(k, val);
  if (v.sort !== "joined") q.set("sort", v.sort);
  if (v.per !== 50) q.set("per", String(v.per));
  if (v.page > 1) q.set("page", String(v.page));
  for (const [k, val] of Object.entries(extra)) {
    if (val === null) q.delete(k);
    else q.set(k, val);
  }
  const s = q.toString();
  return `/admin${s ? `?${s}` : ""}`;
}

/** One table row as the server worked it out: display text only. */
export type PersonRow = {
  id: string; name: string; email: string; signIn: string; batch: string | null; place: string; role: string | null;
  test: boolean; runs: string; runsExtra: boolean; cv: string; cvExtra: boolean; seen: string; href: string; open: boolean;
};

export const hasFilter = (f: Filter) => Object.values(f).some(Boolean);

export type Facet = { value: string; label?: string; n: number };
export type Facets = { batches: Facet[]; sources: Facet[]; locations: Facet[]; roles: Facet[] };

/** One removable chip per active filter, with the link that drops it (and goes back to page 1). */
export function filterChips(v: View, facets: Facets): { label: string; href: string }[] {
  const label = (list: Facet[], val: string) => list.find((f) => f.value === val)?.label ?? val;
  const names: [keyof Filter, string][] = [
    ["q", `Search: ${v.filter.q}`],
    ["batch", v.filter.batch === NONE ? "No folder" : `Folder: ${v.filter.batch}`],
    ["source", v.filter.source === NONE ? "No join link" : `Join link: ${v.filter.source}`],
    ["loc", v.filter.loc === NONE ? "No location" : `Location: ${label(facets.locations, v.filter.loc ?? "")}`],
    ["exp", `Experience: ${v.filter.exp ? EXP_BANDS[v.filter.exp] : ""}`],
    ["role", v.filter.role === NONE ? "No target role" : `Target role: ${label(facets.roles, v.filter.role ?? "")}`],
    ["act", v.filter.act ? ACTIVITY[v.filter.act] : ""],
    ["kind", v.filter.kind ? KINDS[v.filter.kind] : ""],
  ];
  return names.filter(([k]) => v.filter[k]).map(([k, text]) => {
    const filter = { ...v.filter };
    delete filter[k];
    return { label: text, href: viewHref({ ...v, filter, page: 1 }) };
  });
}

/** "1–50 of 312" for the page shown. */
export function rangeText(page: number, per: number, total: number): string {
  if (total === 0) return "0 of 0";
  const from = (page - 1) * per + 1;
  return `${Math.min(from, total)}–${Math.min(page * per, total)} of ${total.toLocaleString("en-IN")}`;
}

export const pageCount = (per: number, total: number) => Math.max(1, Math.ceil(total / per));

/** The page numbers to show: first, last and two either side of the current one, with gaps as null. */
export function pageList(page: number, pages: number): (number | null)[] {
  const want = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((p) => p >= 1 && p <= pages));
  const out: (number | null)[] = [];
  let last = 0;
  for (const p of [...want].sort((a, b) => a - b)) {
    if (p - last > 1) out.push(null);
    out.push(p);
    last = p;
  }
  return out;
}

/** What a bulk change does, for its confirm dialog. */
export function bulkQuestion(kind: "runs" | "cv" | "batch" | "bin", amount: number, batch: string, people: number): string {
  const ppl = `${people.toLocaleString("en-IN")} ${people === 1 ? "person" : "people"}`;
  if (kind === "batch") return batch ? `Move ${ppl} to folder "${batch}"?` : `Take ${ppl} out of their folder?`;
  if (kind === "bin") return `Move ${ppl} to the bin?`;
  const what = kind === "runs" ? (Math.abs(amount) === 1 ? "Prepare run" : "Prepare runs") : Math.abs(amount) === 1 ? "free CV build" : "free CV builds";
  return amount >= 0 ? `Give ${amount} ${what} to ${ppl}?` : `Take back ${-amount} ${what} from ${ppl}?`;
}

/** The message after a bulk credit change, including how many got less than asked because of a limit. */
export function bulkResult(kind: "runs" | "cv", asked: number, got: { people: number; runs: number; cv: number; capped: number }): string {
  const total = kind === "runs" ? got.runs : got.cv;
  const what = kind === "runs" ? "Prepare runs" : "free CV builds";
  const head = asked >= 0
    ? `Gave ${total} ${what} in all to ${got.people} ${got.people === 1 ? "person" : "people"}.`
    : `Took back ${-total} ${what} in all from ${got.people} ${got.people === 1 ? "person" : "people"}.`;
  const limit = kind === "runs" ? "0 to 100 extra runs" : "0 to 20 extra CV builds";
  return got.capped ? `${head} ${got.capped} got less than asked, to stay within ${limit}.` : head;
}
