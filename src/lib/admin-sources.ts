/**
 * /admin → Sources: what admin_sources returns, read safely, and the filters. Plain data, no
 * server code, so it can be tested on its own.
 */
import { CHANNELS } from "@/lib/sources/channels";
import { PROVIDER_LABEL, type FeedProvider } from "@/lib/sources/boards";

export type CatalogRow = {
  id: string; provider: FeedProvider; board: string; company: string; active: boolean; created_at: string;
  last_checked_at: string | null; last_status: "ok" | "not_found" | "failed" | null; last_error: string | null;
  last_found: number | null; fail_streak: number; checking: boolean; open_jobs: number;
};
export type FollowedRow = { provider: FeedProvider; board: string; company: string; followers: number; failing: number; last_checked_at: string | null; in_catalog: boolean };
export type ChannelRow = { url: string; followers: number; failing: number; last_checked_at: string | null };
export type Sources = {
  catalog: CatalogRow[]; open_jobs: number; followed: FollowedRow[]; channels: ChannelRow[];
  own_feeds: { feeds: number; people: number; failing: number };
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []) as Record<string, unknown>[];
const isProvider = (v: unknown): v is FeedProvider => typeof v === "string" && v in PROVIDER_LABEL;

export function readSources(raw: unknown): Sources {
  const o = (raw ?? {}) as Record<string, unknown>;
  const own = (o.own_feeds ?? {}) as Record<string, unknown>;
  return {
    catalog: arr(o.catalog).filter((c) => typeof c.id === "string" && isProvider(c.provider)).map((c) => ({
      ...(c as unknown as CatalogRow), active: c.active !== false, checking: c.checking === true,
      fail_streak: num(c.fail_streak), open_jobs: num(c.open_jobs), last_found: c.last_found == null ? null : num(c.last_found),
    })),
    open_jobs: num(o.open_jobs),
    followed: arr(o.followed).filter((f) => isProvider(f.provider)).map((f) => ({
      ...(f as unknown as FollowedRow), followers: num(f.followers), failing: num(f.failing), in_catalog: f.in_catalog === true,
    })),
    channels: arr(o.channels).filter((c) => typeof c.url === "string").map((c) => ({
      url: c.url as string, followers: num(c.followers), failing: num(c.failing), last_checked_at: (c.last_checked_at as string | null) ?? null,
    })),
    own_feeds: { feeds: num(own.feeds), people: num(own.people), failing: num(own.failing) },
  };
}

/** The addresses of Job Hunter's suggested feeds, which admin_sources counts by name. */
export const channelUrls = () => CHANNELS.map((c) => c.url);

export const isFailing = (c: Pick<CatalogRow, "last_status">) => c.last_status === "not_found" || c.last_status === "failed";

export const SOURCE_FILTERS = {
  all: "All", greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", smartrecruiters: "SmartRecruiters",
  failing: "Failing", paused: "Paused", feeds: "Feeds",
} as const;
export type SourceFilter = keyof typeof SOURCE_FILTERS;

export function readSourceFilter(v: unknown): SourceFilter {
  return typeof v === "string" && v in SOURCE_FILTERS ? (v as SourceFilter) : "all";
}

/** The catalog companies a filter and a search show. "feeds" shows none: it is for the feeds list. */
export function filterCatalog(rows: CatalogRow[], f: SourceFilter, q: string): CatalogRow[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((c) => {
    if (f === "feeds") return false;
    if (f === "failing" && !isFailing(c)) return false;
    if (f === "paused" && c.active) return false;
    if (f in PROVIDER_LABEL && c.provider !== f) return false;
    return !needle || c.company.toLowerCase().includes(needle) || c.board.toLowerCase().includes(needle);
  });
}

/** One line on a company's health, in plain words. */
export function healthText(c: CatalogRow): string {
  if (!c.active) return "Paused";
  if (c.checking) return "Being read now";
  if (!c.last_checked_at || !c.last_status) return "Not read yet";
  if (c.last_status === "ok") return "OK";
  const label = c.last_status === "not_found" ? "Board not found" : "Could not read";
  return c.fail_streak > 1 ? `${label}, ${c.fail_streak} times in a row` : label;
}

/** Totals for the top of the tab. */
export function sourceTotals(s: Sources) {
  return {
    companies: s.catalog.length,
    active: s.catalog.filter((c) => c.active).length,
    failing: s.catalog.filter((c) => c.active && isFailing(c)).length,
    openJobs: s.open_jobs,
    followedBoards: s.followed.length,
    feeds: s.channels.reduce((n, c) => n + c.followers, 0) + s.own_feeds.feeds,
    lastRead: s.catalog.reduce<string | null>((m, c) => (c.last_checked_at && (!m || c.last_checked_at > m) ? c.last_checked_at : m), null),
  };
}
