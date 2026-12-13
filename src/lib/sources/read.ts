import { rolePhrases, rolesFor, titleHasRole } from "@/lib/fit/match";
import { fetchBoard, fetchFeed, fetchHimalayas, type Fetcher, type Posting, type SourceRef } from "./boards";
import { channelByUrl } from "./channels";

/** Without roles to pick by, a channel adds at most this many of its newest jobs. */
const NO_ROLES_MAX = 50;
const CACHE_MS = 60 * 60 * 1000;
// Channels are the same for everyone, and their sites ask not to be read more than about hourly.
const cache = new Map<string, { at: number; jobs: Promise<Posting[]> }>();
function shared(key: string, read: () => Promise<Posting[]>): Promise<Posting[]> {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k);
  const hit = cache.get(key);
  if (hit) return hit.jobs;
  const jobs = read();
  cache.set(key, { at: now, jobs });
  jobs.catch(() => cache.delete(key));
  return jobs;
}

/** A We Work Remotely region such as "USA Only" rules out candidates in India; "Asia Only" does not. */
const openToIndia = (p: Posting) => !p.location || /\b(india|asia|apac|anywhere|world(wide)?)\b/i.test(p.location);

/** The roles to pick channel jobs by; empty without an approved profile. */
export const sourceRoles = (profile: { preferences: unknown; data: unknown } | null): string => (profile ? rolesFor(profile.preferences, profile.data) : "");

/**
 * What a followed source lists now. Boards, Google Alerts and other feeds the candidate chose are
 * kept whole; ready-made channels cover every kind of job, so only the candidate's roles are kept.
 */
export async function readSource(s: SourceRef, roles: string, fetcher?: Fetcher): Promise<Posting[]> {
  if (s.provider !== "rss" && s.provider !== "himalayas") return fetchBoard(s.provider, s.board, s.company, fetcher);
  const url = s.feed_url ?? "";
  const channel = channelByUrl(url);
  if (!channel && s.provider === "rss") return fetchFeed(url, fetcher);
  const phrases = rolePhrases(roles);
  const read = () => (s.provider === "himalayas" ? fetchHimalayas(url, phrases, fetcher) : fetchFeed(url, fetcher));
  const jobs = fetcher ? await read() : await shared(s.provider === "himalayas" ? `${url}|${phrases.join("|").toLowerCase()}` : url, read);
  const open = jobs.filter(openToIndia);
  return phrases.length ? open.filter((p) => titleHasRole(p.title, roles)) : open.slice(0, NO_ROLES_MAX);
}
