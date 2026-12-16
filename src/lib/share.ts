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

import { wantedPlaces } from "@/lib/fit/places";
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
  // LinkedIn's other title: "Head of Procurement at Acme Pay — Bengaluru, Karnataka, India | LinkedIn Jobs".
  // A dash-separated part at the end that is only a place is the city, not part of the company.
  const dash = t.match(/^(.+?)\s+[–—]\s+([^–—]+)$/);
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
 * `company` and `place` come only from our Chrome extension, read from the page's own job listing
 * data; when present they win over what the tab title suggests.
 */
export function readShared(p: { title?: string; text?: string; url?: string; company?: string; place?: string }): Shared {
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
  // Only a link came (LinkedIn's app often sends just that): its own words may still name the job.
  if (!best.title) best = { ...best, ...fromLink(source_url) };
  const company = (p.company ?? "").trim() || best.company;
  const location = (p.place ?? "").trim() || best.location;
  return { title: best.title.slice(0, 300), company: company.slice(0, 300), location: location.slice(0, 300), source_url, description, notAJob };
}

const SMALL = new Set(["a", "an", "and", "at", "for", "in", "of", "on", "or", "the", "to", "with"]);
const words = (slug: string) => slug.split("-").filter(Boolean).map((w, i) =>
  /^(?:[ivx]+|ii|iii|sde|vp|ux|ui|ai|ml|qa|hr|it|b2b|b2c|saas|api|sql|cto|cfo|ceo|coo|cmo|cpo)$/i.test(w) ? w.toUpperCase()
  : i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

/**
 * Title and company from a LinkedIn job link of the form /jobs/view/senior-product-manager-at-acme-pay-4123456789,
 * read from the address itself; the page is never opened. Blank for a link with only a number.
 */
export function fromLink(url: string): { title: string; company: string } {
  let u: URL;
  try { u = new URL(url); } catch { return { title: "", company: "" }; }
  const host = u.hostname.replace(/^www\./, "");
  if (!(host === "linkedin.com" || host.endsWith(".linkedin.com"))) return { title: "", company: "" };
  const m = decodeURIComponent(u.pathname).match(/^\/jobs\/view\/([a-z0-9-]+?)-\d{6,}\/?$/i);
  const at = m ? m[1].lastIndexOf("-at-") : -1;
  if (!m || at <= 0) return { title: "", company: "" };
  return { title: words(m[1].slice(0, at)).slice(0, 300), company: words(m[1].slice(at + 4)).slice(0, 300) };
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
