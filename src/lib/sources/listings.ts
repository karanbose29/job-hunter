/**
 * Read a job out of a feed item that only has a page title and a link, such as a Google Alert
 * result. Each hiring site writes its page titles its own way ("Product Manager @ Acme - Jobs").
 */
type Listing = { title: string; company: string; location: string };

/** "Job page" addresses on known hiring sites; their other pages are lists or company profiles. */
const JOB_PATH: [RegExp, RegExp][] = [
  [/(^|\.)wellfound\.com$/, /^\/jobs\/\d+/],
  [/(^|\.)instahyre\.com$/, /^\/job-\d+/],
  [/(^|\.)cutshort\.io$/, /^\/job\/./],
  [/(^|\.)greenhouse\.io$/, /\/jobs\/\d+/],
  [/^jobs\.(eu\.)?lever\.co$/, /^\/[^/]+\/[0-9a-f-]{36}/i],
  [/^jobs\.ashbyhq\.com$/, /^\/[^/]+\/[0-9a-f-]{36}/i],
];
const LIST_TITLE = /\bjobs? (openings? )?(in|near|for)\b|\b\d[\d,]*\+? .*\bjobs\b|\bvacanc(y|ies) in\b|\binterview questions\b|\bsalar(y|ies)\b/i;

/** Whether a link is one job's page, rather than a list of jobs, a company page or an article about jobs. */
export function isJobPage(url: string, title: string): boolean {
  const u = new URL(url);
  const known = JOB_PATH.find(([host]) => host.test(u.hostname));
  if (known) return known[1].test(u.pathname);
  return u.pathname !== "/" && !LIST_TITLE.test(title);
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const nameOf = (slug: string) => decodeURIComponent(slug).replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();

/** Title, company and place from a page title, by site. The site's own name stands in for an unknown company. */
export function readListing(pageTitle: string, url: string): Listing {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, "");
  const title = pageTitle.replace(/\s*[|\-–]\s*(Cutshort|Wellfound|Instahyre|Greenhouse|Lever)\s*$/i, "").trim();
  const slug = (() => { try { return nameOf(u.pathname.split("/").filter(Boolean)[0] ?? ""); } catch { return ""; } })();
  let m: RegExpMatchArray | null;
  if (/(^|\.)weworkremotely\.com$/.test(host) && (m = title.match(/^(.+?): (.+)$/))) return { title: m[2], company: m[1], location: "" };
  if (host === "jobs.ashbyhq.com") {
    m = title.match(/^(.+) @ (.+?)(?: - Jobs)?$/);
    return m ? { title: m[1], company: m[2], location: "" } : { title, company: slug, location: "" };
  }
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    m = title.match(/^Job Application for (.+) at (.+)$/i);
    return m ? { title: m[1], company: m[2], location: "" } : { title, company: slug, location: "" };
  }
  if (/^jobs\.(eu\.)?lever\.co$/.test(host)) {
    // "Company - Title" or "Title - Company": whichever end is the company in the address.
    const parts = title.split(" - ");
    const isCompany = (s: string) => squash(s).length >= 3 && squash(slug).startsWith(squash(s));
    if (parts.length > 1 && isCompany(parts[0])) return { title: parts.slice(1).join(" - "), company: parts[0], location: "" };
    if (parts.length > 1 && isCompany(parts.at(-1)!)) return { title: parts.slice(0, -1).join(" - "), company: parts.at(-1)!, location: "" };
    return { title, company: slug, location: "" };
  }
  if (/(^|\.)cutshort\.io$/.test(host) && (m = title.match(/^(.+?) is hiring (?:via )?(.+) job in (.+)$/i))) return { title: m[2], company: m[1], location: m[3] };
  if (/(^|\.)instahyre\.com$/.test(host) && (m = title.match(/^(.+) job at (.+)$/i))) return { title: m[1], company: m[2], location: "" };
  if (/(^|\.)wellfound\.com$/.test(host) && (m = title.match(/^(.+) at (.+?)(?: • (.+))?$/))) return { title: m[1], company: m[2], location: (m[3] ?? "").replace(/ • /g, ", ") };
  return { title, company: host, location: "" };
}
