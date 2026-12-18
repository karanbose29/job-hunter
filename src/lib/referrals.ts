/**
 * Referral graph, the part with no database: reading the contact files a candidate exports
 * (LinkedIn Connections.csv, Google Contacts CSV, vCard), matching people to the companies they
 * are looking at, and starting a message asking for a referral. Files are read in the browser;
 * only the rows the candidate chooses to import are sent.
 */
import { pickFacts, type Draft } from "@/lib/prep/drafts";
import type { ProfileData } from "@/lib/profile";

export const CONTACT_SOURCES = ["manual", "linkedin_csv", "google_contacts", "vcf"] as const;
export type ContactSource = (typeof CONTACT_SOURCES)[number];
export type ImportSource = Exclude<ContactSource, "manual">;
export const SOURCE_LABEL: Record<ContactSource, string> = { manual: "Added by you", linkedin_csv: "LinkedIn", google_contacts: "Google Contacts", vcf: "Phone or vCard" };

export const STRENGTHS = [3, 2, 1] as const;
export type Strength = (typeof STRENGTHS)[number];
/** How the candidate describes the relationship. */
export const STRENGTH_LABEL: Record<Strength, string> = { 3: "Know well, such as a former colleague", 2: "Acquaintance", 1: "Barely, or through someone else" };
/** What that makes of them as a way in to a company. */
export const PATH_LABEL: Record<Strength, string> = { 3: "Strong", 2: "Warm", 1: "2nd-degree" };
export const toStrength = (v: unknown): Strength => (v === 1 || v === 3 ? v : 2);

// ---------- names that mean the same ----------

const LEGAL = /( (and|inc|incorporated|llc|llp|lp|ltd|limited|pvt|private|corp|corporation|co|company|plc|gmbh|ag|sa|bv|nv|pte|pty|srl|ab|oy|kk))+$/;

/** One spelling of a company name. The same rules as company_key() in the database, which fills contacts.company_normalized. */
export function companyKey(name: string): string {
  return name.toLowerCase().replace(/&/g, " and ").replace(/[.'’`]/g, "").replace(/[-\s,;:/\\()[\]{}|"“”*+!?#@_–—]+/g, " ").trim().replace(LEGAL, "");
}

/** "Google India" and "Google" are one employer to a candidate. "Bank of India" is not "Bank of". */
export function employerKey(key: string): string {
  const short = key.replace(/ india$/, "");
  return short !== key && short.length >= 4 && !/ (of|the)$/.test(short) ? short : key;
}
/** Every stored spelling that belongs to one employer key. */
export const employerSpellings = (key: string) => [key, `${key} india`];

/** The same LinkedIn profile however its link was written, or null. The same rules as linkedin_key() in the database. */
export function linkedinKey(url: string): string | null {
  const slug = url.match(/^https:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/in\/([^/?#\s]+)/i)?.[1];
  return slug ? `https://www.linkedin.com/in/${slug.toLowerCase()}` : null;
}

// Mailboxes anyone can open. They say nothing about where a person works.
const WEBMAIL = new Set(["gmail", "googlemail", "yahoo", "ymail", "rocketmail", "outlook", "hotmail", "live", "msn", "icloud", "me", "mac", "aol", "proton", "protonmail", "pm", "zoho", "zohomail", "rediff", "rediffmail", "gmx", "mail", "email", "yandex", "fastmail", "hey", "tutanota", "tuta", "duck", "qq", "163", "126", "sina", "naver", "hushmail", "inbox", "comcast", "verizon", "att", "sbcglobal", "btinternet", "airtelmail", "sify", "vsnl", "bsnl", "appleid"]);
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "edu", "gov", "res", "gen", "firm", "ind", "nic", "or", "ne", "go"]);

/** The company behind a work email address ("asha@in.tata-steel.co.in" → "Tata Steel"), or "" for webmail and alumni addresses. */
export function companyFromEmail(email: string): string {
  const labels = email.trim().toLowerCase().split("@")[1]?.split(".").filter(Boolean) ?? [];
  if (labels.length < 2 || labels.some((l) => /^(alumni?|alum)$/.test(l))) return "";
  const ending = labels.length >= 3 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 2 : 1;
  const name = labels.at(-1 - ending)!;
  if (WEBMAIL.has(name)) return "";
  return name.length <= 3 ? name.toUpperCase() : name.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

// ---------- reading files ----------

export type ImportRow = {
  name: string; company: string; title: string; email: string; profile_url: string;
  /** The company was worked out from a work email address, not stated. */
  inferred?: boolean;
};
export type ParsedFile = {
  source: ImportSource;
  rows: ImportRow[];
  /** Entries left out because they have no person's name. */
  unnamed: number;
  /** LinkedIn files made from 20 December 2026 may leave these columns out. */
  noCompanyColumn: boolean;
};
/** A file we cannot read, in words for the candidate. */
export class ImportFileError extends Error {}

/** Rows of a CSV file: quotes, doubled quotes, and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const endRow = () => { row.push(cell); rows.push(row); row = []; cell = ""; };
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; endRow(); }
    else cell += ch;
  }
  if (cell || row.length) endRow();
  return rows;
}

const tidy = (v: string | undefined, max: number) => (v ?? "").replace(/[\u0000-\u001f\u007f \s]+/g, " ").trim().slice(0, max).trim();
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** The first address for writing to them; a work address, if any, names the company. */
function readEmails(values: string[]) {
  const all = values.map((v) => v.trim().replace(/^mailto:/i, "")).filter((v) => v.length <= 320 && EMAIL.test(v));
  return { email: all[0] ?? "", company: all.map(companyFromEmail).find(Boolean) ?? "" };
}
function profileLink(url: string | undefined): string {
  const v = (url ?? "").trim().replace(/^http:/i, "https:").replace(/^(?=(www\.)?linkedin\.com\/)/i, "https://");
  return linkedinKey(v) && v.length <= 500 ? v : "";
}
function toRow(f: { name: string; company?: string; title?: string; emails?: string[]; url?: string }): ImportRow | null {
  const name = tidy(f.name, 200);
  if (!name) return null;
  const { email, company: fromEmail } = readEmails(f.emails ?? []);
  const stated = tidy(f.company, 200);
  return { name, company: stated || fromEmail, title: tidy(f.title, 200), email, profile_url: profileLink(f.url), ...(!stated && fromEmail ? { inferred: true } : {}) };
}
const gather = (found: (ImportRow | null)[]) => ({ rows: found.filter((r): r is ImportRow => !!r), unnamed: found.filter((r) => !r).length });

/** LinkedIn's Connections.csv or a Google Contacts CSV, told apart by their column names. */
export function parseContactsCsv(text: string): ParsedFile {
  const table = parseCsv(text);
  const heads = (r: string[]) => r.map((h) => h.trim().toLowerCase());
  // LinkedIn puts notes above the column names, and how many lines has changed over time.
  const at = table.slice(0, 25).findIndex((r) => {
    const h = heads(r);
    return (h.includes("first name") && h.includes("last name")) || h.includes("given name") || (h.includes("name") && h.some((x) => /^e-?mail/.test(x)));
  });
  if (at < 0) throw new ImportFileError("This doesn't look like a contacts export. Choose LinkedIn's Connections.csv, a Google Contacts CSV or a .vcf file. Column names need to be in English.");
  const head = heads(table[at]);
  const body = table.slice(at + 1).filter((r) => r.some((c) => c.trim()));
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const cell = (r: string[], i: number) => (i < 0 ? "" : r[i] ?? "");

  const google = head.some((h) => /^e-mail \d/.test(h) || h === "organization name" || h === "organization 1 - name" || h === "given name");
  if (google) {
    const full = col("name"), parts = [col("first name", "given name"), col("middle name", "additional name"), col("last name", "family name")];
    const org = col("organization name", "organization 1 - name"), title = col("organization title", "organization 1 - title");
    const mails = head.flatMap((h, i) => (/^e-mail \d+ - value$/.test(h) ? [i] : []));
    const sites = head.flatMap((h, i) => (/^website \d+ - value$/.test(h) ? [i] : []));
    return {
      source: "google_contacts", noCompanyColumn: false,
      ...gather(body.map((r) => toRow({
        name: cell(r, full).trim() || parts.map((i) => cell(r, i).trim()).filter(Boolean).join(" "),
        company: cell(r, org).split(":::")[0], title: cell(r, title).split(":::")[0],
        emails: mails.flatMap((i) => cell(r, i).split(":::")), // Google joins several values this way
        url: sites.flatMap((i) => cell(r, i).split(":::")).find((u) => profileLink(u)),
      }))),
    };
  }
  const first = col("first name"), last = col("last name");
  if (first < 0 || last < 0) throw new ImportFileError("This file has no First Name and Last Name columns. Choose the Connections.csv file from LinkedIn's export.");
  const company = col("company", "company name"), title = col("position", "title", "job title");
  const email = col("email address", "email"), url = col("url", "profile url", "linkedin url", "public profile url");
  return {
    source: "linkedin_csv", noCompanyColumn: company < 0,
    ...gather(body.map((r) => toRow({ name: `${cell(r, first)} ${cell(r, last)}`, company: cell(r, company), title: cell(r, title), emails: [cell(r, email)], url: cell(r, url) }))),
  };
}

function quotedPrintable(v: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < v.length; i++) {
    const hex = v[i] === "=" ? v.slice(i + 1, i + 3) : "";
    if (/^[0-9a-f]{2}$/i.test(hex)) { bytes.push(parseInt(hex, 16)); i += 2; }
    else bytes.push(...new TextEncoder().encode(v[i]));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
const unescapeVcard = (v: string) => v.replace(/\\([nN,;:\\])/g, (_, c: string) => (/n/i.test(c) ? " " : c));
const splitVcard = (v: string) => v.replace(/\\;/g, "\u0000").split(";").map((p) => unescapeVcard(p.replace(/\u0000/g, ";")).trim());

/** Phone and address book exports (.vcf), versions 2.1 to 4.0. Phone numbers, photos and addresses are never read. */
export function parseVcards(text: string): ParsedFile {
  const lines = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "") // a long line continued on the next
    .split("\n");
  const found: (ImportRow | null)[] = [];
  let card: { fn: string; n: string[]; org: string; title: string; emails: string[]; url: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const colon = lines[i].search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (colon < 0) continue;
    const [prop, ...params] = lines[i].slice(0, colon).split(";");
    const key = prop.replace(/^[^.]*\./, "").trim().toUpperCase(); // "item1.EMAIL"
    let value = lines[i].slice(colon + 1);
    if (key === "BEGIN" && /^vcard$/i.test(value.trim())) { card = { fn: "", n: [], org: "", title: "", emails: [], url: "" }; continue; }
    if (!card) continue;
    if (params.some((p) => /quoted-printable/i.test(p))) {
      while (value.endsWith("=") && i + 1 < lines.length) value = value.slice(0, -1) + lines[++i];
      value = quotedPrintable(value);
    }
    if (key === "FN") card.fn ||= unescapeVcard(value).trim();
    else if (key === "N") card.n = splitVcard(value);
    else if (key === "ORG") card.org ||= splitVcard(value)[0];
    else if (key === "TITLE") card.title ||= unescapeVcard(value);
    else if (key === "EMAIL") card.emails.push(unescapeVcard(value));
    else if (key === "URL" || key === "X-SOCIALPROFILE") card.url ||= profileLink(unescapeVcard(value));
    else if (key === "END") {
      const [family, given, middle] = card.n;
      const name = card.fn || [given, middle, family].filter(Boolean).join(" ");
      // A card whose name is its organisation is a business, not a person who could refer anyone.
      found.push(card.org && name === card.org ? null : toRow({ name, company: card.org, title: card.title, emails: card.emails, url: card.url }));
      card = null;
    }
  }
  if (found.length === 0) throw new ImportFileError("There are no contacts in this file.");
  return { source: "vcf", noCompanyColumn: false, ...gather(found) };
}

/** Read a contacts file, going by what is in it; the name decides only whether it is a zip. */
export function parseContactsFile(fileName: string, text: string): ParsedFile {
  if (/\.zip$/i.test(fileName) || text.startsWith("PK\u0003\u0004")) throw new ImportFileError("That is the whole LinkedIn zip. Open it and choose the Connections.csv file inside.");
  const parsed = /^﻿?\s*BEGIN:VCARD/i.test(text) ? parseVcards(text) : parseContactsCsv(text);
  if (parsed.rows.length === 0) throw new ImportFileError("There are no people in this file.");
  return parsed;
}

// ---------- comparing with the contacts already there ----------

export type ExistingContact = { id: string; name: string; company: string; title: string; email: string; profile_url: string };
export type ImportFill = { id: string } & Partial<Pick<ImportRow, "company" | "title" | "email" | "profile_url">>;
export type ImportPlan = { add: ImportRow[]; fill: ImportFill[]; unchanged: number };

const FILLABLE = ["company", "title", "email", "profile_url"] as const;
const nameKey = (r: { name: string; company: string }) => `${r.name.toLowerCase().replace(/\s+/g, " ").trim()}|${companyKey(r.company)}`;

/**
 * What an import would do. The same person is the same LinkedIn profile, or else the same name at
 * the same company. Two people with different LinkedIn profiles are never merged, even with one
 * name. For someone already there, only blanks are filled in.
 */
export function planImport(existing: ExistingContact[], rows: ImportRow[]): ImportPlan {
  type Known = ExistingContact & { added?: ImportRow };
  const byLink = new Map<string, Known>(), byName = new Map<string, Known[]>();
  const remember = (k: Known) => {
    const link = linkedinKey(k.profile_url);
    if (link) byLink.set(link, k);
    byName.set(nameKey(k), [...(byName.get(nameKey(k)) ?? []), k]);
  };
  existing.forEach((e) => remember({ ...e }));
  const add: ImportRow[] = [], fills = new Map<string, ImportFill>();
  let unchanged = 0;
  for (const row of rows) {
    const link = linkedinKey(row.profile_url);
    const known = (link && byLink.get(link)) || byName.get(nameKey(row))?.find((k) => !link || !linkedinKey(k.profile_url));
    if (!known) {
      const mine = { ...row };
      add.push(mine);
      remember({ id: "", ...mine, added: mine });
      continue;
    }
    const blanks = FILLABLE.filter((f) => !known[f] && row[f]);
    if (blanks.length === 0) { unchanged++; continue; }
    for (const f of blanks) {
      known[f] = row[f];
      if (known.added) known.added[f] = row[f];
      else fills.set(known.id, { ...(fills.get(known.id) ?? { id: known.id }), [f]: row[f] });
    }
    if (known.added) unchanged++; // twice in the file: one person
    if (link) byLink.set(link, known);
  }
  return { add, fill: [...fills.values()], unchanged };
}

// ---------- companies and ways in ----------

/** One open role the candidate is looking at. */
export type TargetRole = {
  title: string; url: string | null; location: string | null;
  /** The employer's own number for the role, when its link shows it. */
  roleId: string | null;
  /** Set when the role is on the candidate's tracker. */
  jobId: string | null;
  /** In the candidate's words: "Ready", "Applied", "Fits" or "Partly fits". */
  status: string;
  /** Sorts roles: the candidate's own applications first, then the best matches. */
  rank: number;
};
export type TargetCompany = { key: string; name: string; roles: TargetRole[] };

export type GraphContact = { id: string; name: string; title: string; company: string; email: string; profile_url: string; how_we_know: string; strength: Strength };
export type CompanyPath = TargetCompany & {
  contacts: GraphContact[];
  /** The warmest way in, or null when the candidate knows no one there. */
  best: Strength | null;
};

/** Sites that list other employers' jobs: their numbers mean nothing to the employer. */
const JOB_SITES = /(^|\.)(linkedin|naukri|indeed|glassdoor|foundit|monster|instahyre|himalayas|weworkremotely|google)\./i;
/** The employer's number for a role, as its own link shows it (greenhouse.io/acme/jobs/4012345). Null when there is none to quote. */
export function roleIdFrom(url: string | null): string | null {
  let u: URL;
  try { u = new URL(url ?? ""); } catch { return null; }
  if (JOB_SITES.test(u.hostname)) return null;
  return u.searchParams.get("gh_jid")?.match(/^\d{4,20}$/)?.[0] ?? u.pathname.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "").match(/(?:^|[/_-])(\d{5,20})(?=$|[/_-])/)?.[1] ?? null;
}

/** Roles grouped by employer: "Google", "Google LLC" and "Google India" are one. */
export function groupTargets(roles: (TargetRole & { company: string })[]): TargetCompany[] {
  const by = new Map<string, TargetCompany>();
  for (const { company, ...role } of roles) {
    const key = employerKey(companyKey(company));
    if (!key) continue;
    const t = by.get(key);
    if (t) t.roles.push(role);
    else by.set(key, { key, name: company.trim(), roles: [role] });
  }
  for (const t of by.values()) t.roles.sort((a, b) => a.rank - b.rank);
  return [...by.values()];
}

/** Each company with the people the candidate knows there: the warmest way in first, then most people, then most roles. */
export function matchPaths(targets: TargetCompany[], contacts: GraphContact[]): CompanyPath[] {
  const at = new Map<string, GraphContact[]>();
  for (const c of contacts) {
    const key = employerKey(companyKey(c.company));
    if (key) at.set(key, [...(at.get(key) ?? []), c]);
  }
  return targets.map((t) => {
    const people = (at.get(t.key) ?? []).sort((a, b) => b.strength - a.strength || a.name.localeCompare(b.name));
    return { ...t, contacts: people, best: people[0]?.strength ?? null };
  }).sort((a, b) => (b.best ?? 0) - (a.best ?? 0) || b.contacts.length - a.contacts.length || b.roles.length - a.roles.length || a.name.localeCompare(b.name));
}

/** A company worked out from an email address, spelled as the candidate's matched company is ("Tatasteel" → "Tata Steel"). */
export function settleInferred(rows: ImportRow[], targets: { name: string }[]): ImportRow[] {
  const squeeze = (s: string) => employerKey(companyKey(s)).replace(/ /g, "");
  const names = new Map(targets.map((t) => [squeeze(t.name), t.name]));
  return rows.map((r) => (r.inferred && names.has(squeeze(r.company)) ? { ...r, company: names.get(squeeze(r.company))! } : r));
}

export const atTarget = (company: string, keys: ReadonlySet<string>) => !!company && keys.has(employerKey(companyKey(company)));

/** What to say beside a job when the candidate knows people there, warmest first. Someone they barely know is not called a warm intro. */
export function knownThere(company: string, contacts: Pick<GraphContact, "name" | "strength">[]): string | null {
  if (contacts.length === 0) return null;
  if (contacts.length > 1) return `${contacts.length} contacts at ${company.trim()}`;
  return `${contacts[0].strength === 1 ? "Contact there" : "Warm intro"}: ${contacts[0].name}`;
}

// ---------- asking ----------

/** The little of the profile a request needs. */
export type AskProfile = Pick<ProfileData, "full_name" | "phone" | "facts">;
export type AskChannel = "linkedin" | "email";
const firstName = (name: string) => name.trim().replace(/^(dr|mr|mrs|ms|miss|prof|shri|smt)\.?\s+/i, "").split(/\s+/)[0] || "[name]";
const stop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
/** "Worked together at Lumen" reads as a sentence after "We"; anything else is left for the candidate to word. */
const TOGETHER = /^(worked|met|studied|overlapped|went|played|served|interned|volunteered|shared|used to|were|are|both|did|built|ran|co-?founded)\b/i;

/**
 * A short request to one person about one role, for the candidate to edit and send themselves.
 * Only says what the candidate has told us: how they know each other in their own words, and facts
 * from the approved profile word for word. The rest is a [gap].
 */
export function buildReferralAsk(contact: Pick<GraphContact, "name" | "how_we_know" | "strength">, role: Pick<TargetRole, "title" | "roleId" | "url"> & { company: string }, profile: AskProfile | null, channel: AskChannel): Draft {
  const me = profile?.full_name || "[your name]";
  const how = contact.how_we_know.trim().replace(/\s+/g, " ");
  const shared = !how ? "[How you know each other, in a few words.]"
    : TOGETHER.test(how) ? `We ${stop(how[0].toLowerCase() + how.slice(1))}`
      : /^we\b/i.test(how) ? stop(how[0].toUpperCase() + how.slice(1)) : `[How you know each other: ${how.slice(0, 50).replace(/[[\]]/g, "")}]`;
  const what = `the ${role.title} role at ${role.company}${role.roleId ? ` (job ID ${role.roleId})` : ""}`;
  const facts = profile ? pickFacts(profile) : [];
  // LinkedIn messages are read on a phone: one short fact at most.
  const said = channel === "email" ? facts : facts.filter((f) => f.text.length <= 160).slice(0, 1);
  const why = said.length === 0 ? "[One thing you have done that fits this role.]"
    : channel === "email" ? `Why I think I fit:\n\n${said.map((f) => `- ${stop(f.text.trim())}`).join("\n")}` : `A bit about my work: ${stop(said[0].text.trim())}`;
  // Someone they barely know is asked for a pointer, not to put their name to it.
  const ask = contact.strength === 1
    ? "Could you point me to someone on the team, or tell me how hiring works there?"
    : "Would you be comfortable referring me? If so, I can send my CV and a short note you can forward.";
  const body = [
    `Hi ${firstName(contact.name)},`,
    `${shared} I'm interested in ${what}.`,
    why,
    `${ask} No problem at all if not.`,
    role.url ? `The role: ${role.url}` : "",
    channel === "email" ? ["Thank you,", me, profile?.phone].filter(Boolean).join("\n") : `Thanks,\n${me}`,
  ].filter(Boolean).join("\n\n");
  return { subject: `${role.title} at ${role.company}: ${contact.strength === 1 ? "a quick question" : "would you refer me?"}`, body, fact_ids: said.map((f) => f.id) };
}

/**
 * A short check-in on a referral request that has had no answer. Nothing to fill in: it names only
 * the role and the candidate.
 */
export function buildReferralCheckIn(contact: Pick<GraphContact, "name">, role: Pick<TargetRole, "title"> & { company: string }, profile: AskProfile | null, channel: AskChannel): Draft {
  const me = profile?.full_name || "[your name]";
  const body = [
    `Hi ${firstName(contact.name)},`,
    `Just checking in on my note about the ${role.title} role at ${role.company}. Completely fine if it's not a good time, or if a referral isn't possible.`,
    channel === "email" ? ["Thank you,", me, profile?.phone].filter(Boolean).join("\n") : `Thanks,\n${me}`,
  ].join("\n\n");
  return { subject: `${role.title} at ${role.company}: checking in`, body, fact_ids: [] };
}

// ---------- warm paths ----------

/** Where a referral request stands for one person and one of the candidate's jobs. */
export type AskState = { contactId: string; jobId: string; status: "not_asked" | "asked" | "agreed" | "referred" | "declined"; on: string | null };
export type WarmPath = { contact: GraphContact; path: CompanyPath; ask: AskState | null };
/** The furthest a request has gone wins when one person is asked about several roles. */
const ASK_ORDER = ["referred", "agreed", "asked", "declined"] as const;

/** One entry per person the candidate knows at a company they are looking at: the warmest first, then the most roles. */
export function warmPaths(paths: CompanyPath[], asks: AskState[]): WarmPath[] {
  const byPair = new Map(asks.map((a) => [`${a.contactId}|${a.jobId}`, a]));
  return paths.flatMap((path) => path.contacts.map((contact) => {
    const mine = path.roles.flatMap((r) => (r.jobId ? [byPair.get(`${contact.id}|${r.jobId}`)] : [])).filter((a): a is AskState => a !== undefined);
    const ask = ASK_ORDER.map((s) => mine.find((a) => a.status === s)).find((a) => a !== undefined) ?? null;
    return { contact, path, ask };
  })).sort((a, b) => b.contact.strength - a.contact.strength || b.path.roles.length - a.path.roles.length || a.contact.name.localeCompare(b.contact.name));
}

/** The three counts at the top of Referrals. */
export function askCounts(paths: CompanyPath[], asks: AskState[]) {
  return {
    companies: paths.filter((p) => p.best !== null).length,
    waiting: asks.filter((a) => a.status === "asked").length,
    agreed: asks.filter((a) => a.status === "agreed" || a.status === "referred").length,
  };
}
