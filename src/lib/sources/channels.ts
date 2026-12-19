/**
 * Ready-made channels and the Google Alert builder. Plain data and text only, so it can run in
 * the browser. A candidate never sees or types a feed address for a channel.
 *
 * Left out on purpose: Google News RSS (its feed forbids anything but a personal feed reader, and
 * company searches return news, not jobs) and Remotive (its terms do not allow this use).
 */
export type Channel = { id: string; provider: "rss" | "himalayas"; name: string; about: string; url: string; site: string; siteUrl: string };

export const CHANNELS: Channel[] = [
  {
    id: "india-remote", provider: "himalayas", name: "India remote", about: "Remote jobs open to people in India, searched for your roles.",
    url: "https://himalayas.app/jobs/api/search?country=IN&sort=recent&ai_training=hide", site: "Himalayas", siteUrl: "https://himalayas.app",
  },
  {
    id: "wwr-engineering", provider: "rss", name: "Remote engineering", about: "Programming jobs that are not limited to another region.",
    url: "https://weworkremotely.com/categories/remote-programming-jobs.rss", site: "We Work Remotely", siteUrl: "https://weworkremotely.com",
  },
  {
    id: "wwr-product", provider: "rss", name: "Remote product", about: "Product jobs that are not limited to another region.",
    url: "https://weworkremotely.com/categories/remote-product-jobs.rss", site: "We Work Remotely", siteUrl: "https://weworkremotely.com",
  },
];
export const channelByUrl = (url: string | null | undefined) => CHANNELS.find((c) => c.url === url);

/** Paths that hold single job pages, so an alert brings jobs rather than search pages. */
export const ALERT_SITES = [
  { id: "careers", label: "Company career pages", paths: ["job-boards.greenhouse.io", "boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com"] },
  { id: "wellfound", label: "Wellfound", paths: ["wellfound.com/jobs"] },
  { id: "instahyre", label: "Instahyre", paths: ["instahyre.com"] },
  { id: "cutshort", label: "Cutshort", paths: ["cutshort.io/job"] },
] as const;
export type AlertSite = (typeof ALERT_SITES)[number]["id"];

const phrase = (s: string) => { const t = s.replace(/["()]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80); return t && `"${t}"`; };

/** Cities job pages name two ways: an alert for "Bengaluru" alone misses every page that says "Bangalore". */
const CITY_SPELLINGS = [["Bengaluru", "Bangalore"], ["Gurugram", "Gurgaon"]];

const cityPhrase = (city: string) => {
  const names = CITY_SPELLINGS.find((n) => n.some((x) => x.toLowerCase() === city.trim().toLowerCase()));
  return names ? `(${names.map(phrase).join(" OR ")})` : phrase(city);
};

/** The Google search for an alert, such as `"Product Manager" "Pune" (site:a OR site:b)`. */
export function alertQuery(o: { role: string; city?: string; company?: string; sites: readonly AlertSite[] }): string {
  const paths = ALERT_SITES.filter((s) => o.sites.includes(s.id)).flatMap((s) => s.paths.map((p) => `site:${p}`));
  // Google finds nothing for a single site in brackets.
  const where = paths.length > 1 ? `(${paths.join(" OR ")})` : paths[0] ?? "";
  return [phrase(o.company ?? ""), phrase(o.role), cityPhrase(o.city ?? ""), where].filter(Boolean).join(" ");
}
/** The id of the Google Alert section on /sources, so a company with no job board can be sent there. */
export const ALERT_SECTION = "google-alert";
export const alertUrl = (query: string) => `https://www.google.com/alerts?q=${encodeURIComponent(query)}`;
