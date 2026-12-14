/**
 * Explained matching of a found posting against the candidate's approved preferences.
 * Uses only what both sides state. Anything missing or unreadable is "unknown" and is shown as
 * something to check; it is never counted as a match. Pay is never converted between currencies
 * and never relaxed. This is not a prediction of interviews or hiring.
 */
import { preferencesSchema, profileDataSchema, type Preferences, type ProfileData } from "@/lib/profile";
import { inWantedPlace, wantedPlaces, wantsSomewhere } from "./places";
import { hasPhrase, plainTitle, roleNames, withoutSeniority } from "./roles";

/** Changed whenever the rules do: matches stored under an older method are worked out again when next shown. */
export const MATCH_METHOD = "preferences_v2";

export type CriterionResult = "meets" | "partly" | "misses" | "unknown";
export type Criterion = { topic: "Role" | "Location" | "Work arrangement" | "Pay" | "Skills"; result: CriterionResult; note: string };
export type MatchLevel = "meets" | "partly" | "misses";
/**
 * `level` and `to_check` come from the preferences only (Role, Location, Work arrangement, Pay).
 * Skills is shown alongside, with `skills` listing the candidate's skills the posting mentions.
 */
export type Match = { method: typeof MATCH_METHOD; level: MatchLevel; criteria: Criterion[]; to_check: number; skills?: string[] };

export type PostingFacts = {
  title: string;
  location: string | null;
  workplace: "remote" | "hybrid" | "onsite" | null;
  compensation: string | null;
  /** The posting's text (description, or what is kept of it), for the Skills check. */
  text?: string | null;
};

/** The words of a title that say what the job is. Two-letter ones count here: AI, HR, QA, VP. */
const FILLER = new Set(["of", "the", "and", "for", "in", "to", "at", "on", "or", "an", "as", "by", "with", "ii", "iii", "iv", "vi", "role", "team", "job"]);
const titleTerms = (text: string) => [...new Set(plainTitle(text).split(" "))].filter((t) => t.length > 1 && !FILLER.has(t) && !/^\d+$/.test(t));

/** "Product Manager, Program Manager; Head of Ops" → separate role phrases. */
export function rolePhrases(desired: string): string[] {
  return desired.split(/[,;/\n|]|\bor\b/i).map((s) => s.trim()).filter((s) => titleTerms(s).length > 0).slice(0, 10);
}

/**
 * The roles to look for: the candidate's chosen roles, or else their profile headline
 * ("Senior Product Manager | Fintech"), so jobs can be found as soon as the profile is approved.
 */
export function rolesFor(preferences: unknown, data: unknown): string {
  const prefs = preferencesSchema.parse(preferences ?? {});
  if (prefs.desired_roles.trim()) return prefs.desired_roles;
  return profileDataSchema.parse(data).headline.split(/[|•·@]|\bat\b/i)[0].trim();
}

/** Whether there is anything to look for: chosen roles or a headline. */
export function hasRoles(preferences: unknown, data: unknown): boolean {
  return rolesFor(preferences, data).length > 0;
}

// Seniority words are compared separately: "Senior Product Manager" is still a Product Manager role.
const SENIORITY = new Set(["senior", "sr", "junior", "jr", "lead", "principal", "staff", "associate", "head", "chief", "director", "vp", "manager", "intern"]);

function roleCriterion(title: string, desired: string): Criterion {
  const phrases = rolePhrases(desired);
  if (phrases.length === 0) return { topic: "Role", result: "unknown", note: "Add the roles you want to your profile preferences to check this." };
  const plain = plainTitle(title);
  const has = new Set(titleTerms(title));
  let best: { phrase: string; all: boolean; core: number } | null = null;
  for (const p of phrases) {
    const [own, ...others] = roleNames(p);
    const want = titleTerms(own);
    // The candidate's own words may come in any order; another name for the role must appear as written.
    const all = want.every((t) => has.has(t)) || others.some((n) => hasPhrase(plain, n));
    const coreWant = want.filter((t) => !SENIORITY.has(t));
    const core = coreWant.filter((t) => has.has(t)).length / Math.max(coreWant.length, 1);
    if (!best || Number(all) > Number(best.all) || (all === best.all && core > best.core)) best = { phrase: p, all, core };
  }
  if (best!.all) return { topic: "Role", result: "meets", note: `Matches a role you want (${best!.phrase}).` };
  if (best!.core >= 0.5) return { topic: "Role", result: "partly", note: `Related to a role you want (${best!.phrase}), but the title differs.` };
  return { topic: "Role", result: "misses", note: `Not one of the roles you want (${phrases.join(", ")}).` };
}

const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim().split(" ").filter(Boolean);
const LEADING_SENIORITY = new Set(["senior", "sr", "junior", "jr", "lead", "principal", "staff", "associate"]);

/**
 * Whether the title contains one of the wanted roles as a phrase, in order: "Senior Product
 * Manager II" contains "Product Manager"; "Product Marketing Manager" does not. Seniority words at
 * the start of a wanted role are left out, so "Senior Product Manager" also finds "Product Manager".
 * Other names of a listed role count too ("COO" for "Chief operating officer").
 */
export function titleHasRole(title: string, desiredRoles: string): boolean {
  const plain = plainTitle(title);
  return rolePhrases(desiredRoles).some((phrase) => roleNames(phrase).some((n) => hasPhrase(plain, withoutSeniority(n))));
}

// Countries and regions a remote posting may be based in (APAC is left out: it can include India).
const ABROAD = /\b(US|USA|U\.S\.|United States|Americas?|North America|Canada|UK|United Kingdom|England|London|Europe|EMEA|EU|Germany|France|Netherlands|Ireland|Spain|Poland|Portugal|LATAM|Brazil|Mexico|Australia|Japan|Philippines|New York|San Francisco|Seattle|NYC)\b/;
export const IN_INDIA = /\b(india|bengaluru|bangalore|mumbai|pune|hyderabad|chennai|gurugram|gurgaon|noida|delhi|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh)\b/i;

function locationCriterion(job: PostingFacts, prefs: Preferences, profile: ProfileData): Criterion {
  const loc = (job.location ?? "").trim();
  const wantedText = prefs.locations.trim() || profile.location.trim();
  const remote = job.workplace === "remote" || /\bremote\b/i.test(loc);
  if (remote) {
    if (/\bindia\b/i.test(loc)) return { topic: "Location", result: "meets", note: `Remote within India (${loc}).` };
    // Remote, but based in another country or region: shown, with eligibility to check.
    const abroad = loc.match(ABROAD);
    if (abroad && IN_INDIA.test(wantedText)) return { topic: "Location", result: "unknown", note: `Remote, based in ${abroad[0]} (${loc}). Check that they hire from India.` };
    return { topic: "Location", result: "unknown", note: loc ? `Remote (${loc}). Check that candidates in your country are eligible.` : "Remote, with no country stated. Check eligibility." };
  }
  if (!loc) return { topic: "Location", result: "unknown", note: "The posting has no location." };
  const wanted = wantedPlaces(wantedText);
  if (!wantsSomewhere(wanted)) return { topic: "Location", result: "unknown", note: "Add preferred locations to your profile to check this." };
  if (inWantedPlace(loc, wanted)) {
    return { topic: "Location", result: "meets", note: prefs.locations.trim() ? `In your preferred locations (${loc}).` : `Where you live (${loc}); you have not set preferred locations.` };
  }
  return { topic: "Location", result: "misses", note: `${loc} is not in ${prefs.locations.trim() ? "your preferred locations" : "where you live"} (${wantedText}).` };
}

function workplaceCriterion(job: PostingFacts, prefs: Preferences): Criterion {
  const want = prefs.work_arrangement;
  const label = { remote: "remote", hybrid: "hybrid", onsite: "on site" } as const;
  if (!want) return { topic: "Work arrangement", result: "unknown", note: "Set your preferred work arrangement to check this." };
  if (!job.workplace) return { topic: "Work arrangement", result: "unknown", note: "The posting does not say remote, hybrid or on site." };
  if (want === "any" || want === job.workplace) return { topic: "Work arrangement", result: "meets", note: `${label[job.workplace][0].toUpperCase()}${label[job.workplace].slice(1)}, as you prefer.` };
  return { topic: "Work arrangement", result: "misses", note: `The role is ${label[job.workplace]}; you prefer ${label[want]}.` };
}

// ---------- pay ----------

export type Pay = { currency: string; min: number; max: number; period: "year" | "month" };
const CURRENCY: [RegExp, string][] = [[/₹|\binr\b|\brs\.?\b|\blpa\b|\blakh|\blac\b|\bcrore|\bcr\b/i, "INR"], [/\bsgd\b|(?<!u)s\$/i, "SGD"], [/\baud\b|\ba\$/i, "AUD"], [/\bcad\b|\bc\$/i, "CAD"], [/\$|\busd\b/i, "USD"], [/€|\beur\b/i, "EUR"], [/£|\bgbp\b/i, "GBP"], [/\baed\b/i, "AED"]];

/**
 * Read a pay figure or range: "₹40L - ₹55L", "INR 3,000,000 to 4,500,000 per-year-salary",
 * "$172K - $280K", "40 LPA", "2.5 lakh per month". Returns null when the currency, the amount or
 * an hourly/daily period makes it unreadable; callers treat that as unknown.
 */
export function parsePay(text: string): Pay | null {
  const t = text.replace(/,/g, "").trim();
  if (!t) return null;
  const currency = CURRENCY.find(([re]) => re.test(t))?.[1];
  if (!currency) return null;
  if (/\b(hour|hourly|hr|day|daily|weeks?|weekly|fortnight|fortnightly)\b/i.test(t)) return null;
  const period: Pay["period"] = /\b(month|monthly|per month|pm|p\.m\.)\b|\/\s*mo/i.test(t) ? "month" : "year";
  const lpa = /\blpa\b/i.test(t);
  const nums = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(k|m|l|lakhs?|lacs?|lpa|cr|crores?|million)?\b/gi)]
    .map(([, n, unit]) => {
      const u = (unit ?? "").toLowerCase();
      const mult = u === "k" ? 1e3 : u === "m" || u === "million" ? 1e6 : /^(l|lakh|lakhs|lac|lacs|lpa)$/.test(u) ? 1e5 : /^(cr|crore|crores)$/.test(u) ? 1e7 : lpa ? 1e5 : 1;
      return Number(n) * mult;
    })
    .filter((n) => n >= 100);
  if (nums.length === 0) return null;
  return { currency, min: Math.min(...nums), max: Math.max(...nums), period };
}

const perYear = (p: Pay, n: number) => (p.period === "month" ? n * 12 : n);
const fmt = (p: Pay, n: number) => `${p.currency} ${Math.round(n).toLocaleString(p.currency === "INR" ? "en-IN" : "en-US")} a year`;

function payCriterion(job: PostingFacts, prefs: Preferences): Criterion {
  const wantText = prefs.salary_preference.trim();
  if (!wantText) return { topic: "Pay", result: "unknown", note: "Add your pay preference to check this." };
  const want = parsePay(wantText);
  if (!want) return { topic: "Pay", result: "unknown", note: `Your pay preference "${wantText}" could not be read. Write it like "₹40 LPA" or "$150K a year".` };
  if (!job.compensation) return { topic: "Pay", result: "unknown", note: "The posting does not state pay." };
  const offer = parsePay(job.compensation);
  if (!offer) return { topic: "Pay", result: "unknown", note: `The posted pay (${job.compensation}) could not be compared.` };
  if (offer.currency !== want.currency) return { topic: "Pay", result: "unknown", note: `Posted in ${offer.currency} (${job.compensation}); your preference is in ${want.currency}. Not converted.` };
  const need = perYear(want, want.min);
  const top = perYear(offer, offer.max);
  const bottom = perYear(offer, offer.min);
  if (top < need) return { topic: "Pay", result: "misses", note: `Posted up to ${fmt(offer, top)}, below your ${fmt(want, need)}.` };
  if (bottom >= need) return { topic: "Pay", result: "meets", note: `Posted from ${fmt(offer, bottom)}, at or above your ${fmt(want, need)}.` };
  return { topic: "Pay", result: "partly", note: `The posted range (${job.compensation}) reaches your ${fmt(want, need)} only at the top.` };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The candidate's skills that the text mentions, each as a whole phrase ("SQL", "A/B testing",
 * "C++"), ignoring case and a plural "s". Skills of one or two letters ("R", "Go") must match
 * exactly as written, so "go" in a sentence does not count.
 */
export function skillsIn(text: string, skills: string[]): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const found: string[] = [];
  for (const raw of skills) {
    const skill = raw.trim();
    const key = skill.toLowerCase();
    if (!skill || seen.has(key)) continue;
    seen.add(key);
    const body = escapeRe(skill).replace(/\s+/g, "\\s+");
    const re = new RegExp(`(?<![\\p{L}\\p{N}+#])${body}s?(?![\\p{L}\\p{N}+#])`, skill.length <= 2 ? "u" : "iu");
    if (re.test(text)) found.push(skill);
  }
  return found;
}

/** Below this length the text is only a summary, too short to say a skill is missing. */
const FULL_TEXT = 400;

function skillsCriterion(job: PostingFacts, profile: ProfileData): { c: Criterion; found: string[] } {
  if (profile.skills.length === 0) return { c: { topic: "Skills", result: "unknown", note: "Add skills to your profile to see which ones each job asks for." }, found: [] };
  const text = [job.title, job.text ?? ""].join("\n");
  const found = skillsIn(text, profile.skills);
  const list = found.slice(0, 8).join(", ") + (found.length > 8 ? ` and ${found.length - 8} more` : "");
  if (found.length >= 3) return { c: { topic: "Skills", result: "meets", note: `Mentions ${found.length} of your skills: ${list}.` }, found };
  if (found.length > 0) return { c: { topic: "Skills", result: "partly", note: `Mentions ${found.length === 1 ? "one" : "two"} of your skills: ${list}.` }, found };
  if ((job.text ?? "").length < FULL_TEXT) return { c: { topic: "Skills", result: "unknown", note: "Only a short summary is kept here. Open the posting to compare skills." }, found };
  return { c: { topic: "Skills", result: "misses", note: "None of the skills in your profile are mentioned." }, found };
}

export function matchPosting(job: PostingFacts, profile: ProfileData, prefs: Preferences): Match {
  const criteria = [
    roleCriterion(job.title, prefs.desired_roles),
    locationCriterion(job, prefs, profile),
    workplaceCriterion(job, prefs),
    payCriterion(job, prefs),
  ];
  const level: MatchLevel = criteria.some((c) => c.result === "misses") ? "misses"
    : criteria[0].result === "meets" && criteria.every((c) => c.result !== "partly") ? "meets"
    : "partly";
  const to_check = criteria.filter((c) => c.result === "unknown").length;
  const skills = skillsCriterion(job, profile);
  return { method: MATCH_METHOD, level, criteria: [...criteria, skills.c], to_check, skills: skills.found };
}

export const MATCH_LABEL: Record<MatchLevel, string> = {
  meets: "Matches your preferences",
  partly: "Partly matches",
  misses: "Outside your preferences",
};

// ---------- similar packages ----------

/** An application the candidate already has in Ready or Applied, as the similarity check sees it. */
export type DonorPackage = {
  applicationId: string; company: string; title: string;
  /** The candidate's skills that job's posting mentions. */
  skills: string[];
  /** Whether the candidate has approved its CV wording. */
  approved: boolean;
};
export type DonorMatch = { donorApplicationId: string; donorCompany: string; donorTitle: string; similarityPct: number };

/** From this similarity on, an earlier package is offered as a starting point. */
export const SIMILAR_PCT = 75;
const TITLE_SHARE = 0.6;

const LEVEL = /^(i{1,3}|iv|v|l?\d+)$/;
const NOT_ROLE = new Set(["remote", "hybrid", "onsite", "india"]);

/** The role a title names: no brackets, seniority, level or workplace. "Senior Product Manager II (Remote)" → product manager. */
function roleWords(title: string): string[] {
  const all = words(title);
  const w = words(title.replace(/\([^)]*\)/g, " ")).filter((x) => !NOT_ROLE.has(x));
  while (w.length > 1 && LEADING_SENIORITY.has(w[0])) w.shift();
  while (w.length > 1 && LEVEL.test(w[w.length - 1])) w.pop();
  return w.length ? w : all;
}

/** Shared words and word pairs, 0 to 1. Pairs keep "Product Marketing Manager" apart from "Product Manager". */
function titleOverlap(a: string, b: string): number {
  const parts = (t: string) => {
    const w = roleWords(t);
    return new Set([...w, ...w.slice(1).map((x, i) => `${w[i]} ${x}`)]);
  };
  const [x, y] = [parts(a), parts(b)];
  if (x.size === 0 || y.size === 0) return 0;
  return (2 * [...x].filter((t) => y.has(t)).length) / (x.size + y.size);
}

/**
 * How alike two jobs are for this candidate, 0 to 100: 60% the role in the title, 40% which of the
 * candidate's skills both postings mention. With no skills found on either side there is nothing to
 * compare, so a matching title alone stays below SIMILAR_PCT.
 */
export function similarityPct(a: { title: string; skills: string[] }, b: { title: string; skills: string[] }): number {
  const [x, y] = [a, b].map((j) => new Set(j.skills.map((s) => s.trim().toLowerCase()).filter(Boolean)));
  const both = [...x].filter((s) => y.has(s)).length;
  const either = x.size + y.size - both;
  return Math.round(100 * (TITLE_SHARE * titleOverlap(a.title, b.title) + (1 - TITLE_SHARE) * (either ? both / either : 0)));
}

/** The earlier package most like this job, if any is close enough: the most similar, then an approved one, then the first listed. */
export function findBestDonorPackage(target: { title: string; skills: string[] }, existing: DonorPackage[]): DonorMatch | null {
  let best: { p: DonorPackage; pct: number } | null = null;
  for (const p of existing) {
    const pct = similarityPct(target, p);
    if (pct < SIMILAR_PCT) continue;
    if (!best || pct > best.pct || (pct === best.pct && p.approved && !best.p.approved)) best = { p, pct };
  }
  return best && { donorApplicationId: best.p.applicationId, donorCompany: best.p.company, donorTitle: best.p.title, similarityPct: best.pct };
}
