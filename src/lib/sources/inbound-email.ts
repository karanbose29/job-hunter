import { createHash } from "node:crypto";
import { decodeEntities, htmlToText } from "./html";
import { safeEmployerUrl } from "@/lib/url";

/**
 * Forwarded job-alert emails: read the links a candidate's own alert emails contain, with no AI
 * call and no fetching. A link counts as a job only when it matches a job portal's or applicant
 * system's job-page address, so unsubscribe, settings, profile and social links never do.
 */

export const INBOUND_DOMAIN = "inbound.job-hunter.tech";
export const inboundAddress = (alias: string) => `${alias}@${INBOUND_DOMAIN}`;

/** Senders whose emails we read jobs from (the domain or any subdomain of it). */
export const JOB_SENDER_DOMAINS = [
  "linkedin.com", "naukri.com", "instahyre.com", "wellfound.com", "angel.co", "hirist.tech", "cutshort.io",
  "greenhouse.io", "lever.co", "ashbyhq.com", "workable.com", "smartrecruiters.com",
] as const;

/** The addresses the downloadable Gmail filter forwards. */
export const FILTER_SENDERS = [
  "jobalerts-noreply@linkedin.com", "info@naukri.com", "no-reply@instahyre.com",
  "notifications@wellfound.com", "no-reply@greenhouse.io", "no-reply@lever.co",
] as const;

export const GMAIL_FORWARDING_SENDER = "forwarding-noreply@google.com";

export type InboundEmail = {
  /** Every address the email was delivered to (To, envelope recipients). */
  recipients: string[];
  from: string;
  subject: string;
  html: string;
  text: string;
  messageId: string;
  /** Resend sends only metadata: the id to fetch the body with. */
  resendEmailId?: string;
};

export type EmailedJob = {
  external_id: string;
  title: string;
  company: string;
  location: string | null;
  workplace: "remote" | "hybrid" | "onsite" | null;
  url: string;
  summary: string;
};

/** The longest body we read. Alert emails are far smaller; this bounds the work a hostile email can cause. */
const MAX_BODY = 1_000_000;
const MAX_JOBS = 100;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const ADDRESS = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/** Plain addresses (lower case) from "Name <a@b>", ["a@b"], {Address}, [{email}] and similar. */
export function addressesOf(v: unknown): string[] {
  if (typeof v === "string") return (v.match(ADDRESS) ?? []).map((a) => a.toLowerCase());
  if (Array.isArray(v)) return v.flatMap(addressesOf);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return addressesOf(o.Address ?? o.address ?? o.email ?? o.Email ?? "");
  }
  return [];
}

function header(headers: unknown, name: string): string {
  if (!headers || typeof headers !== "object") return "";
  if (Array.isArray(headers)) {
    const h = headers.find((x) => str((x as Record<string, unknown>)?.name).toLowerCase() === name);
    return str((h as Record<string, unknown> | undefined)?.value);
  }
  const hit = Object.entries(headers as Record<string, unknown>).find(([k]) => k.toLowerCase() === name);
  return hit ? str(hit[1]) || (Array.isArray(hit[1]) ? str(hit[1][0]) : "") : "";
}

/** A stable id when the provider gives no Message-ID, so the same email is still kept once. */
function fallbackId(from: string, subject: string, body: string) {
  return "sha256:" + createHash("sha256").update(`${from}\n${subject}\n${body.slice(0, 5000)}`).digest("hex");
}

function one(o: Record<string, unknown>): InboundEmail | null {
  const recipients = [...new Set([
    ...addressesOf(o.to ?? o.To), ...addressesOf(o.recipient ?? o.recipients ?? o.Recipients),
    ...addressesOf(o.received_for), ...addressesOf(o.envelope && (o.envelope as Record<string, unknown>).to),
  ])];
  const from = addressesOf(o.from ?? o.From ?? o.sender ?? o.Sender)[0] ?? "";
  const subject = str(o.subject ?? o.Subject).slice(0, 500);
  const html = str(o.html ?? o.RawHtmlBody ?? o.HtmlBody ?? o["body-html"]).slice(0, MAX_BODY);
  const text = str(o.text ?? o.RawTextBody ?? o.TextBody ?? o.ExtractedMarkdownMessage ?? o["body-plain"]).slice(0, MAX_BODY);
  const rawId = str(o.message_id ?? o.messageId ?? o.MessageId ?? o["Message-ID"]) || header(o.headers ?? o.Headers, "message-id");
  const messageId = rawId.trim().replace(/^<|>$/g, "").slice(0, 300) || fallbackId(from, subject, html || text);
  if (recipients.length === 0) return null;
  const resendEmailId = !html && !text && typeof o.email_id === "string" ? o.email_id : undefined;
  return { recipients, from, subject, html, text, messageId, resendEmailId };
}

/**
 * Emails from a webhook body: Resend (`{type: "email.received", data}`, body fetched separately),
 * Brevo Inbound Parse (`{items: [...]}`), or one flat email object.
 */
export function normalizeInbound(body: unknown): InboundEmail[] {
  if (!body || typeof body !== "object") return [];
  const b = body as Record<string, unknown>;
  const list: unknown[] = Array.isArray(b.items) ? b.items
    : b.data && typeof b.data === "object" && !Array.isArray(b.data) ? [b.data]
    : Array.isArray(body) ? body : [b];
  return list.slice(0, 20).flatMap((x) => (x && typeof x === "object" ? [one(x as Record<string, unknown>)] : [])).filter((e): e is InboundEmail => e !== null);
}

/** Merge a body fetched from Resend's received-email API into the email from its webhook. */
export function withResendBody(email: InboundEmail, fetched: unknown): InboundEmail {
  const f = (fetched ?? {}) as Record<string, unknown>;
  const html = str(f.html).slice(0, MAX_BODY);
  const text = str(f.text).slice(0, MAX_BODY);
  return { ...email, html, text, from: email.from || addressesOf(f.from)[0] || "", resendEmailId: undefined };
}

/** The candidate's alias the email was sent to, if any. */
export function aliasFor(email: InboundEmail, domain = INBOUND_DOMAIN): string | null {
  const suffix = "@" + domain.toLowerCase();
  for (const r of email.recipients) {
    if (!r.endsWith(suffix)) continue;
    const local = r.slice(0, -suffix.length).split("+")[0];
    if (/^[a-z0-9_-]{6,32}$/.test(local)) return local;
  }
  return null;
}

const domainOf = (address: string) => address.split("@")[1] ?? "";
const onDomain = (host: string, domains: readonly string[]) => domains.some((d) => host === d || host.endsWith("." + d));

// ---------------------------------------------------------------------------------------------
// Gmail forwarding confirmation
// ---------------------------------------------------------------------------------------------

export function isGmailForwardingConfirmation(email: InboundEmail): boolean {
  return email.from === GMAIL_FORWARDING_SENDER || /gmail forwarding confirmation/i.test(email.subject);
}

/** The 9-digit code and Google's confirmation link from a Gmail forwarding confirmation. */
export function gmailVerification(email: InboundEmail): { code: string | null; url: string | null } {
  const text = email.text || htmlToText(email.html);
  const all = `${email.subject}\n${text}\n${decodeEntities(email.html)}`;
  const code = (all.match(/confirmation code:?\s*(\d{9})\b/i) ?? email.subject.match(/\(#(\d{9})\)/) ?? all.match(/(?<![\d#])(\d{9})(?!\d)/))?.[1] ?? null;
  const rawUrl = all.match(/https:\/\/mail-settings\.google\.com\/mail\/[^\s"'<>)\]]+/)?.[0] ?? null;
  const url = rawUrl && rawUrl.length <= 2000 ? rawUrl.replace(/[.,;]+$/, "") : null;
  return { code, url };
}

// ---------------------------------------------------------------------------------------------
// Job alerts
// ---------------------------------------------------------------------------------------------

/**
 * Who the alert is really from: the email's sender, or, for an email forwarded by hand, the
 * "From:" line of the forwarded message. Null when neither is a job portal.
 */
export function jobSender(email: InboundEmail): string | null {
  if (onDomain(domainOf(email.from), JOB_SENDER_DOMAINS)) return email.from;
  const body = (email.text || htmlToText(email.html)).slice(0, 20000);
  for (const m of body.matchAll(/^\s*(?:>\s*)?From:\s*(.+)$/gim)) {
    const a = addressesOf(m[1])[0];
    if (a && onDomain(domainOf(a), JOB_SENDER_DOMAINS)) return a;
  }
  return null;
}

/** Follow a tracking redirect that carries its destination in the link (never by fetching it). */
function unwrap(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(decodeEntities(raw.trim()));
  } catch {
    return null;
  }
  for (let i = 0; i < 3; i++) {
    const inner = [...u.searchParams.values()].find((v) => /^https?:\/\//i.test(v));
    if (!inner) break;
    try {
      u = new URL(inner);
    } catch {
      break;
    }
  }
  return u;
}

/** The address without its query string (tracking parameters) or fragment. */
function clean(u: URL): string {
  return `https://${u.host}${u.pathname}`;
}

type JobLink = { external_id: string; url: string; board?: string };

/** The job a link points to, with a canonical address, or null if it is not a job page. */
export function jobLink(raw: string): JobLink | null {
  const u = unwrap(raw);
  if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname;
  let m: RegExpMatchArray | null;
  if (onDomain(host, ["linkedin.com"])) {
    m = path.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/) ?? (path.startsWith("/jobs/") ? u.searchParams.get("currentJobId")?.match(/^(\d{6,})$/) ?? null : null);
    return m ? { external_id: `linkedin:${m[1]}`, url: `https://www.linkedin.com/jobs/view/${m[1]}/` } : null;
  }
  if (onDomain(host, ["naukri.com"])) {
    m = path.match(/^\/job-listings-[a-z0-9-]*?-(\d{9,})\/?$/i);
    return m ? { external_id: `naukri:${m[1]}`, url: `https://www.naukri.com${path.replace(/\/$/, "")}` } : null;
  }
  if (onDomain(host, ["instahyre.com"])) {
    m = path.match(/^\/job-(\d+)(?:-[a-z0-9-]*)?\/?$/i);
    return m ? { external_id: `instahyre:${m[1]}`, url: clean(u) } : null;
  }
  if (onDomain(host, ["wellfound.com", "angel.co"])) {
    m = path.match(/\/jobs\/(\d+)(?:-[a-z0-9-]*)?\/?$/i);
    return m ? { external_id: `wellfound:${m[1]}`, url: `https://wellfound.com${path.replace(/\/$/, "")}` } : null;
  }
  if (onDomain(host, ["hirist.tech", "hirist.com"])) {
    m = path.match(/^\/j\/[a-z0-9-]*?-(\d{5,})(?:\.html)?\/?$/i);
    return m ? { external_id: `hirist:${m[1]}`, url: clean(u) } : null;
  }
  if (onDomain(host, ["cutshort.io"])) {
    m = path.match(/^\/job\/[a-z0-9-]*?-([A-Za-z0-9]{6,})\/?$/);
    return m ? { external_id: `cutshort:${m[1]}`, url: clean(u) } : null;
  }
  if (onDomain(host, ["greenhouse.io"])) {
    m = path.match(/^\/([a-z0-9_-]+)\/jobs\/(\d+)\/?$/i);
    const board = m?.[1] ?? (path.startsWith("/embed/job_app") ? u.searchParams.get("for") : null);
    const jid = m?.[2] ?? u.searchParams.get("token");
    return board && jid && /^\d+$/.test(jid) && /^[a-z0-9_-]+$/i.test(board)
      ? { external_id: `greenhouse:${board}:${jid}`, url: `https://job-boards.greenhouse.io/${board}/jobs/${jid}`, board } : null;
  }
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    m = path.match(/^\/([a-z0-9_.-]+)\/([0-9a-f-]{36})(?:\/apply)?\/?$/i);
    return m ? { external_id: `lever:${m[1]}:${m[2]}`, url: `https://${host}/${m[1]}/${m[2]}`, board: m[1] } : null;
  }
  if (host === "jobs.ashbyhq.com") {
    m = path.match(/^\/([^/]+)\/([0-9a-f-]{36})(?:\/application)?\/?$/i);
    return m ? { external_id: `ashby:${m[1]}:${m[2]}`, url: `https://jobs.ashbyhq.com/${m[1]}/${m[2]}`, board: decodeURIComponent(m[1]) } : null;
  }
  if (host === "apply.workable.com") {
    m = path.match(/^\/([a-z0-9_-]+)\/j\/([A-Z0-9]{6,})\/?$/i);
    return m ? { external_id: `workable:${m[1]}:${m[2]}`, url: `https://apply.workable.com/${m[1]}/j/${m[2]}/`, board: m[1] } : null;
  }
  if (host === "jobs.smartrecruiters.com") {
    m = path.match(/^\/([^/]+)\/(\d{6,})(?:-[^/]*)?\/?$/);
    return m ? { external_id: `smartrecruiters:${m[1]}:${m[2]}`, url: clean(u), board: m[1] } : null;
  }
  return null;
}

/** Link text that names an action, not a job. */
const NOT_A_TITLE = /^(view( job| details)?|apply( now)?|easy apply|see (more|all)( jobs)?|more jobs|search( jobs)?|show more|learn more|unsubscribe|manage|settings|\d+ (new )?jobs?|click here|here|open|details|job details|view all|see jobs|save|share)$/i;
const tidy = (s: string) => htmlToText(s).replace(/\s+/g, " ").trim();

const boardName = (board: string) => board.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim().slice(0, 200);

/** Split "Acme · Bengaluru, India (Hybrid)" into company, location and workplace. */
function companyLine(line: string): { company: string; location: string | null; workplace: EmailedJob["workplace"] } {
  const workplace = /\bremote\b/i.test(line) ? "remote" : /\bhybrid\b/i.test(line) ? "hybrid" : /\bon[- ]?site\b/i.test(line) ? "onsite" : null;
  const parts = line.split(/\s+[·•|–—-]\s+/).map((p) => p.replace(/\((remote|hybrid|on-?site)\)/i, "").trim()).filter(Boolean);
  return { company: (parts[0] ?? "").slice(0, 300), location: parts[1]?.slice(0, 300) ?? null, workplace };
}

/** Lines of text just after a link, for the company and place. */
function after(html: string, from: number): string[] {
  return htmlToText(html.slice(from, from + 1200)).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4);
}

const usable = (line: string) => line.length >= 2 && line.length <= 200 && !NOT_A_TITLE.test(line) && !/^https?:\/\//i.test(line) && !/^\d+[\s+]*(applicants?|days?|hours?|weeks?)\b/i.test(line);

/** Jobs from an alert email's links, each once, at most 100. */
export function extractJobs(email: InboundEmail): EmailedJob[] {
  type Draft = { link: JobLink; titles: string[]; following: string[] };
  const found = new Map<string, Draft>();
  const add = (href: string, text: string, following: string[]) => {
    const link = jobLink(href);
    if (!link) return;
    const d = found.get(link.external_id) ?? { link, titles: [], following: [] };
    const t = tidy(text);
    if (t && usable(t)) d.titles.push(t.slice(0, 300));
    if (d.following.length === 0 && t && usable(t)) d.following = following.filter((l) => l !== t);
    found.set(link.external_id, d);
  };

  const html = email.html;
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (found.size >= MAX_JOBS * 2) break;
    add(m[1] ?? m[2] ?? "", m[3], after(html, (m.index ?? 0) + m[0].length));
  }
  if (found.size === 0 && email.text) {
    const lines = email.text.split(/\r?\n/).map((l) => l.trim());
    lines.forEach((line, i) => {
      for (const u of line.match(/https?:\/\/[^\s<>"')\]]+/g) ?? []) {
        // In text alerts the title is usually the line before the link (or the text before it on the same line).
        const before = line.slice(0, line.indexOf(u)).replace(/[:\-–(<\s]+$/, "").trim();
        const prev = lines.slice(Math.max(0, i - 3), i).reverse().filter(Boolean);
        const title = usable(before) ? before : prev.find(usable) ?? "";
        // A line after the link names the company more often than one before the title.
        const next = lines.slice(i + 1, i + 3).find((l) => l && !/https?:\/\//.test(l)) ?? "";
        add(u, title, next && /\s[·•|–—-]\s/.test(next) ? [next] : []);
      }
    });
  }

  const jobs: EmailedJob[] = [];
  for (const d of found.values()) {
    const title = d.titles[0];
    if (!title) continue;
    const next = d.following.find((l) => usable(l) && l !== title) ?? "";
    const parsed = next ? companyLine(next) : { company: "", location: null, workplace: null };
    const company = parsed.company || (d.link.board ? boardName(d.link.board) : "") || "Company not stated";
    const checked = safeEmployerUrl(d.link.url);
    if (!checked.ok || !checked.url.startsWith("https://")) continue;
    jobs.push({
      external_id: d.link.external_id.slice(0, 200), title, company, location: parsed.location,
      workplace: parsed.workplace, url: checked.url, summary: "",
    });
    if (jobs.length >= MAX_JOBS) break;
  }
  return jobs;
}
