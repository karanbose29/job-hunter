/**
 * Reading what a phone shares into Job Hunter (the Share button in the LinkedIn, Naukri or any
 * other app, or a browser): usually a line of text and a link. We use only what the candidate
 * shared, never the page behind the link. Returns best guesses for the candidate to check.
 */
export type Shared = {
  title: string; company: string; location: string; source_url: string; description: string;
  /** The link is to a part of a job site that is not one job, such as an inbox or a search. */
  notAJob: string | null;
};

/** Text longer than this, shared with a title, is the posting itself (selected on the page), not a line naming the job. */
const DESCRIPTION_FROM = 300;

import { placeName, wantedPlaces } from "@/lib/fit/places";
import { UNNAMED_COMPANY } from "@/lib/unnamed";
export { UNNAMED_COMPANY, isUnnamed } from "@/lib/unnamed";

const URL_RE = /https?:\/\/[^\s<>"']+/i;
const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s"'“”‘’:|–—-]+|[\s"'“”‘’:|–—-]+$/g, "").trim();

function safeUrl(raw: string): string {
  const m = raw.match(URL_RE);
  if (!m) return "";
  try {
    const u = new URL(m[0].replace(/[),.;!?]+$/, ""));
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (u.username || u.password) return "";
    return u.toString().slice(0, 2000);
  } catch {
    return "";
  }
}

const SITES = String.raw`LinkedIn|Naukri(?:\.com)?|Indeed(?:\.com)?|Instahyre|Foundit(?:\.in)?|Glassdoor|iimjobs(?:\.com)?|Wellfound|Cutshort|Hirist(?:\.tech)?`;
/** "5 to 8 years of experience", "5-8 Yrs": a part of a job site's tab title that is not the title, company or city. */
const EXPERIENCE = /\b\d+\s*(?:-|to)\s*\d+\s*(?:yrs?|years?)\b|\byears? of experience\b|\bfresher\b/i;

/** "Delhi / NCR, Mumbai (All Areas)", "Remote": every piece is a known place, so it is where, not who. */
export function isPlace(s: string): boolean {
  const pieces = s.split(/[,/;]|\s+(?:and|or|&)\s+/).map((x) => x.replace(/\((?:all areas|hybrid|remote|on-?site)\)/gi, "").trim()).filter(Boolean);
  return pieces.length > 0 && pieces.every((x) => /^(?:remote|hybrid|on-?site|work from home|wfh|pan india|anywhere in india)$/i.test(x) || wantedPlaces(x).ids.size > 0 || wantedPlaces(x).countries.size > 0);
}

/** Title, company and city from the usual share wordings and tab titles; blank when they cannot be told apart. */
function titleAndCompany(line: string): { title: string; company: string; location: string } {
  // Browser tab titles may start with an unread count, or (Greenhouse) with "Job Application for",
  // and end with the site's name, which is never the employer.
  const linkedin = /[-|–—]\s*LinkedIn(?:\s+Jobs)?\s*$/i.test(line.trim());
  const t = clean(line.replace(/^\(\d+\+?\)\s*/, "").replace(/^Job application for\s+/i, "")
    .replace(new RegExp(String.raw`\s*(?:on|via)\s+(?:${SITES})\b.*$`, "i"), "")
    .replace(new RegExp(String.raw`\s*[-|–—]\s*(?:${SITES})(?:\s+Jobs)?\s*$`, "i"), ""));
  if (!t || new RegExp(String.raw`^(?:${SITES})$`, "i").test(t)) return { title: "", company: "", location: "" };
  const where = (s?: string) => clean((s ?? "").replace(/,\s*India$/i, ""));
  // LinkedIn's tab title: "Acme Pay hiring Senior Product Manager in Bengaluru, Karnataka, India | LinkedIn"
  const h = linkedin ? t.match(/^(.+?) hiring (?:an? )?(.+?)(?: in (.+))?$/i) : null;
  if (h && !/\bis$/i.test(h[1])) return { company: clean(h[1]), title: clean(h[2]), location: where(h[3]) };
  // LinkedIn's desktop job title: "Senior Product Manager – Search | Acme Pay | LinkedIn". The bars
  // separate title and company; a dash belongs to the title, even before a city.
  const bars = linkedin ? t.split(/\s+\|\s+/).map(clean).filter(Boolean) : [];
  if (bars.length >= 2) return { title: bars[0], company: bars[1], location: where(bars.slice(2).filter((x) => isPlace(where(x).split(",")[0])).join(", ")) };
  // Beside a search list LinkedIn's tab title names the search, not the job: "Recommended jobs for you | LinkedIn".
  if (linkedin && /\bjobs?\b/i.test(t) && !/\s(?:at|hiring)\s/i.test(t)) return { title: "", company: "", location: "" };
  // LinkedIn's other title: "Head of Procurement at Acme Pay — Bengaluru, Karnataka, India | LinkedIn Jobs".
  // A dash-separated part at the end that is only a place is the city, not part of the company.
  const dash = t.match(/^(.+?)\s+[–—]\s+([^–—|]+)$/);
  // The city is checked on its own: the state that follows ("Karnataka") need not be a known place.
  if (dash && isPlace(where(dash[2]).split(",")[0])) return { ...titleAndCompanyOnly(clean(dash[1])), location: where(dash[2]) };
  // Naukri: "Senior Product Manager - Acme Pay - 5 to 8 years of experience - Bengaluru"
  const parts = t.split(/\s+[-|–—]\s+/);
  const exp = parts.findIndex((x) => EXPERIENCE.test(x));
  if (parts.length >= 3 && exp >= 2) {
    // A confidential or recruiter posting has no company: the part after the title is then the city.
    const named = parts.slice(1, exp).filter((x) => !isPlace(x));
    const places = [...parts.slice(1, exp).filter((x) => isPlace(x)), ...parts.slice(exp + 1)];
    return { title: clean(parts[0]), company: clean(named.join(" - ")), location: where(places.join(", ")) };
  }
  return { ...titleAndCompanyOnly(t), location: "" };
}

function titleAndCompanyOnly(t: string): { title: string; company: string } {
  let m: RegExpMatchArray | null;
  // "Check out this job at Acme Pay: Product Manager"
  m = t.match(/\bjob (?:at|with) (.+?)\s*:\s*(.+)$/i);
  if (m) return { company: clean(m[1]), title: clean(m[2]) };
  // "Acme Pay is hiring a Product Manager" / "Acme Pay is hiring: Product Manager"
  m = t.match(/^(.+?) is hiring(?: for)?(?: an?)?\s*:?\s+(.+)$/i);
  if (m) return { company: clean(m[1]), title: clean(m[2]) };
  // "Product Manager job at Acme Pay in Bengaluru" / "Product Manager at Acme Pay"
  m = t.match(/^(.+?)\s+(?:job|role|opening|position)?\s*(?:at|@)\s+(.+?)(?:\s+(?:in|-|\|)\s+.*)?$/i);
  if (m) return { title: clean(m[1].replace(/\s+(?:job|role|opening|position)$/i, "")), company: clean(m[2]) };
  // "Product Manager - Acme Pay" / "Product Manager | Acme Pay"
  m = t.match(/^(.+?)\s+[-|–—]\s+(.+?)(?:\s+[-|–—]\s+.*)?$/);
  if (m) return { title: clean(m[1]), company: clean(m[2]) };
  return { title: t, company: "" };
}

/**
 * `role` (the job's title), `company` and `place` come only from our Chrome extension, read from the
 * page's own job listing data or the job's heading on LinkedIn; when present they win over what the
 * tab title suggests.
 */
export function readShared(p: { title?: string; text?: string; url?: string; company?: string; place?: string; role?: string }): Shared {
  const title = (p.title ?? "").slice(0, 1000);
  const text = (p.text ?? "").slice(0, 4000);
  const source_url = safeUrl(p.url ?? "") || safeUrl(text) || safeUrl(title);
  // The wording without the link; prefer the text, which apps fill more fully than the title.
  const description = title.trim() && text.length > DESCRIPTION_FROM ? text.trim() : "";
  const words = [description ? "" : text, title].map((s) => s.replace(new RegExp(URL_RE, "gi"), " ")).map((s) => s.split(/\n+/).map(clean).filter(Boolean));
  const lines = [...words[0], ...words[1]];
  let best = { title: "", company: "", location: "" };
  for (const line of lines) {
    const g = titleAndCompany(line);
    if (g.title && g.company) { best = g; break; }
    if (!best.title && g.title) best = g;
  }
  const notAJob = notJobPage(source_url);
  if (notAJob) return { title: "", company: "", location: "", source_url, description, notAJob };
  // The extension read the job's title off the page; it wins over the tab title.
  const role = clean(p.role ?? "");
  if (role) best = { ...best, title: role };
  // Only a link came (LinkedIn's app often sends just that): its own words may still name the job.
  if (!best.title) best = { ...best, ...fromLink(source_url) };
  const company = (p.company ?? "").trim() || best.company;
  const location = (p.place ?? "").trim() || best.location;
  return { title: best.title.slice(0, 300), company: company.slice(0, 300), location: location.slice(0, 300), source_url, description, notAJob };
}

const SMALL = new Set(["a", "an", "and", "at", "for", "in", "of", "on", "or", "the", "to", "with"]);
const words = (slug: string) => slug.split("-").filter(Boolean).map((w, i) =>
  /^(?:[ivx]+|ii|iii|sde|vp|avp|svp|evp|ux|ui|ai|ml|qa|hr|it|b2b|b2c|saas|api|sql|cto|cfo|ceo|coo|cmo|cpo|cio|cxo|md|gm|ca|aif|ipo|sme|ncr|bfsi|fmcg|erp|sap|seo)$/i.test(w) ? w.toUpperCase()
  : i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/** The last word of a job title: what the person is, as against the company's name after it. */
const ROLE_END = /^(?:officer|director|md|ceo|cfo|coo|cto|cio|cmo|cpo|cxo|president|vp|avp|svp|evp|head|lead|manager|gm|engineer|developer|architect|analyst|scientist|designer|consultant|specialist|executive|associate|assistant|coordinator|administrator|accountant|auditor|advisor|adviser|partner|principal|chairman|chairperson|founder|cofounder|owner|controller|strategist|writer|editor|recruiter|officer|representative|agent|trainer|teacher|professor|lecturer|nurse|doctor|pharmacist|technician|operator|supervisor|intern|trainee|fresher|sde|tester|qa|programmer|marketer|planner|buyer|secretary|clerk|counsellor|counselor|therapist|attorney|lawyer|advocate|ca|cs)$/i;
const NO_LINK = { title: "", company: "", location: "" };

/** Places at the end of a run of slug words, read right to left: "bengaluru", "mumbai all areas", "delhi ncr". */
function placesAtEnd(ws: string[]): { rest: string[]; location: string } {
  const found: string[] = [];
  let end = ws.length;
  outer: while (end > 0) {
    if (ws.slice(Math.max(0, end - 2), end).join(" ") === "all areas") { end -= 2; continue; }
    for (const n of [3, 2, 1]) {
      if (end - n < 1) continue;
      const phrase = ws.slice(end - n, end).join(" ");
      const kind = placeName(phrase);
      if (!kind) continue;
      // A country before a city ends a company's name ("Flexi Careers India"), unless it is the only place.
      if (kind === "country" && found.length) continue;
      found.unshift(words(ws.slice(end - n, end).join("-"))); end -= n; continue outer;
    }
    break;
  }
  return { rest: ws.slice(0, end), location: found.join(", ") };
}

/**
 * Title, company and city from a job link's own words, for the sites that put them there; the page
 * is never opened. Blank when the link has only a number (LinkedIn's app) or is from another site.
 * - LinkedIn (browser): /jobs/view/senior-product-manager-at-acme-pay-4123456789
 * - Naukri: /job-listings-{title}-{company}-{city}-{years}-to-{years}-years-{id}. Where the title ends
 *   is a best guess: at its last role word ("Officer", "Director", "MD").
 * - iimjobs: /j/{title, sometimes with the company first}-{id}. Only the title is taken.
 */
export function fromLink(url: string): { title: string; company: string; location: string } {
  let u: URL;
  try { u = new URL(url); } catch { return NO_LINK; }
  const host = u.hostname.replace(/^www\./, "");
  let path: string;
  try { path = decodeURIComponent(u.pathname).toLowerCase(); } catch { return NO_LINK; }
  const cut = (s: string) => s.slice(0, 300);
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    const m = path.match(/^\/jobs\/view\/([a-z0-9-]+?)-\d{6,}\/?$/);
    const at = m ? m[1].lastIndexOf("-at-") : -1;
    if (!m || at <= 0) return NO_LINK;
    return { title: cut(words(m[1].slice(0, at))), company: cut(words(m[1].slice(at + 4))), location: "" };
  }
  if (host === "naukri.com" || host.endsWith(".naukri.com")) {
    const m = path.match(/^\/job-listings-([a-z0-9-]+?)-(\d{1,2})-to-(\d{1,2})-years?-\d{6,}\/?$/) ?? path.match(/^\/job-listings-([a-z0-9-]+?)-\d{6,}\/?$/);
    if (!m) return NO_LINK;
    const { rest, location } = placesAtEnd(m[1].split("-").filter(Boolean));
    // The title ends at its last role word with a company still after it.
    let end = -1;
    for (let i = 0; i < rest.length - 1; i++) if (ROLE_END.test(rest[i])) end = i;
    if (end < 0) return { title: cut(words(rest.join("-"))), company: "", location: cut(location) };
    return { title: cut(words(rest.slice(0, end + 1).join("-"))), company: cut(words(rest.slice(end + 1).join("-"))), location: cut(location) };
  }
  if (host === "iimjobs.com" || host.endsWith(".iimjobs.com")) {
    const m = path.match(/^\/j\/([a-z0-9-]+?)-\d{5,}\/?$/);
    if (!m) return NO_LINK;
    // "15-20-yrs" is the experience asked for, not part of the title.
    const slug = m[1].replace(/-\d{1,2}-\d{1,2}-yrs?\b/g, "").replace(/-\d{1,2}-yrs?\b/g, "");
    return { title: cut(words(slug)), company: "", location: "" };
  }
  return NO_LINK;
}

/**
 * For LinkedIn and Naukri, whose job pages have a known form: the site's name when the link is to
 * something else (an inbox, a feed, a search), so the candidate can open the job and send it again.
 */
export function notJobPage(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\./, "");
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    return /^\/jobs\/view\//.test(u.pathname) || u.searchParams.has("currentJobId") ? null : "LinkedIn";
  }
  if (host === "naukri.com" || host.endsWith(".naukri.com")) return /job-listings-/.test(u.pathname) ? null : "Naukri";
  return null;
}


/**
 * A stand-in title and company for a job shared as a bare link, so it can be saved in one tap and
 * named later: "LinkedIn job 4499149221", or "Job from example.com". Null without a usable link.
 */
export function nameLater(url: string): { title: string; company: string } | null {
  const link = safeUrl(url);
  if (!link) return null;
  const u = new URL(link);
  const host = u.hostname.replace(/^www\./, "");
  const id = u.pathname.match(/(\d{6,})\/?$/)?.[1] ?? u.searchParams.get("currentJobId") ?? "";
  const site = /(^|\.)linkedin\.com$/.test(host) ? "LinkedIn" : /(^|\.)naukri\.com$/.test(host) ? "Naukri" : "";
  return { title: site ? `${site} job${id ? ` ${id}` : ""}` : `Job from ${host}`, company: UNNAMED_COMPANY };
}

/**
 * Where to go after signing in, when a share arrived while signed out. Only the share page is
 * allowed, so the parameter cannot send anyone elsewhere.
 */
export function afterSignIn(next: unknown): string | null {
  if (typeof next !== "string" || next.length > 6000) return null;
  // The path must be exactly /share; whatever follows "?" cannot change where this goes.
  return /^\/share(?:\?[^\r\n]*)?$/.test(next) ? next : null;
}

/** For counting shares, by site and by how much was filled in for the candidate; never the words. */
export function shareKind(s: Shared): { site: string; filled: string } {
  let host = "";
  try { host = new URL(s.source_url).hostname.replace(/^www\./, ""); } catch { /* no link */ }
  const site = /(^|\.)linkedin\.com$/.test(host) ? "linkedin" : /(^|\.)naukri\.com$/.test(host) ? "naukri" : /(^|\.)iimjobs\.com$/.test(host) ? "iimjobs" : host ? "other" : "none";
  const filled = s.notAJob ? "not_a_job" : s.title && s.company ? "both" : s.title ? "title" : "none";
  return { site, filled };
}
