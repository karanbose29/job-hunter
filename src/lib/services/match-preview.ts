import "server-only";
import { draftProfileFromText } from "@/lib/cv/parse";
import { terms } from "@/lib/fit/assess";
import { otherNames } from "@/lib/fit/roles";
import { IN_INDIA, matchPosting, skillsIn, titleHasRole } from "@/lib/fit/match";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { groupExperience } from "@/lib/profile-display";
import { anonClient } from "@/lib/supabase/anon";

/**
 * The landing page's preview: open roles for a CV, worked out by rules with no AI and no account.
 * Nothing is stored. Only role words, skill names and a city leave this file for the database.
 */

const PREVIEW_MATCHES = 5;
const MAX_PER_COMPANY = 2;
const MAX_ROLES = 3;
/** The most titles preview_candidates accepts. */
const MAX_ROLE_NAMES = 5;
const MAX_SKILLS = 40;

// A line is read as a job title only when it has one of these words, so a stray header line (an
// address, a link, a name) is never taken for one or shown back.
const ROLE_WORD = /\b(manager|engineer|developer|analyst|designer|consultant|lead|head|director|architect|scientist|specialist|executive|associate|officer|marketer|accountant|recruiter|strategist|coordinator|administrator|researcher|writer|editor|partner|president|founder|intern|advisor|planner|programmer|tester|buyer|representative|controller|auditor|trainer|producer)\b/i;

// For CVs with no skills section: common skills, looked for in the CV's own text.
const COMMON_SKILLS = [
  "Product management", "Product strategy", "Roadmapping", "User research", "A/B testing", "Product analytics", "Stakeholder management",
  "Agile", "Scrum", "Jira", "Project management", "Program management", "Business analysis", "Market research", "Go-to-market", "Pricing",
  "Financial modelling", "Financial modeling", "Due diligence", "Business development", "Account management", "Customer success", "Salesforce", "HubSpot", "CRM",
  "SEO", "SEM", "Google Ads", "Google Analytics", "Content marketing", "Performance marketing", "Email marketing", "Social media", "Brand management", "Copywriting",
  "Excel", "PowerPoint", "SQL", "Tableau", "Power BI", "Looker", "Python", "Java", "JavaScript", "TypeScript", "React", "Node.js", "Kubernetes", "Docker", "AWS", "Azure", "GCP",
  "Machine learning", "Data analysis", "Figma", "Supply chain", "Procurement", "Logistics", "Operations management", "Process improvement", "Six Sigma", "Payments", "SaaS", "Fintech",
];

const CITY_NAMES: Record<string, string[]> = {
  Bengaluru: ["bengaluru", "bangalore"], Gurugram: ["gurugram", "gurgaon"], Delhi: ["delhi"],
};
const CITY_CANON: Record<string, string> = { Bangalore: "Bengaluru", Gurgaon: "Gurugram", "New Delhi": "Delhi" };

/** Never shown back or sent on: anything that could be a contact detail or a link. */
const isPrivate = (s: string) => /@|https?:|www\.|\.com\b|linkedin|\d[\d\s().-]{6,}\d/i.test(s);

function roleTitle(line: string): string | null {
  const t = line.split(/[|•·@,–—]|\s-\s|\bat\b/i)[0].replace(/\s+/g, " ").trim();
  return t.length <= 60 && t.split(" ").length <= 6 && ROLE_WORD.test(t) && !isPrivate(t) && terms(t).length > 0 ? t : null;
}

export type CvSignals = { roles: string[]; skills: string[]; city: string | null };

/** What the preview uses from a CV: job titles, skills and a city. Names and contact details stay out. */
export function cvSignals(text: string): CvSignals {
  const { data } = draftProfileFromText(text);
  const own = new Set([data.full_name.toLowerCase(), data.email.toLowerCase()]);
  const found = [
    data.headline,
    ...groupExperience(data.facts.filter((f) => f.kind === "experience")).map((g) => g.role?.title ?? ""),
  ].map(roleTitle).filter((r): r is string => r !== null);
  // Unusual layouts: the first line anywhere that reads as a job title.
  if (found.length === 0) {
    const line = text.split("\n").slice(0, 200).map((l) => roleTitle(l.trim())).find((r) => r !== null);
    if (line) found.push(line);
  }
  const roles = [...new Map(found.map((r) => [r.toLowerCase(), r])).values()].slice(0, MAX_ROLES);
  const listed = data.skills.filter((s) => s.length <= 40 && !isPrivate(s) && !own.has(s.toLowerCase()));
  // "SaaS" adds nothing when the CV lists "B2B SaaS": one skill must not count twice.
  const common = skillsIn(text, COMMON_SKILLS).filter((s) => skillsIn(listed.join("\n"), [s]).length === 0);
  const skills = [...new Map([...listed, ...common].map((s) => [s.toLowerCase(), s])).values()].slice(0, MAX_SKILLS);
  const city = data.location && data.location !== "Remote" ? CITY_CANON[data.location] ?? data.location : null;
  return { roles, skills, city };
}

type Candidate = {
  id: string; title: string; company: string; location: string | null; workplace: "remote" | "hybrid" | "onsite" | null;
  compensation: string | null; url: string; provider: string; skills: string[];
};

export type PreviewMatch = {
  id: string; title: string; company: string; location: string | null; ats: string; external_url: string;
  /** Out of 100: up to 40 for the role, 40 for skills the ad mentions, 20 for place. Not a chance of being hired. */
  score: number;
  matchReasons: string[];
  toCheck: string[];
};
export type Preview = {
  extractedSummary: { detectedRoles: string[]; topSkills: string[]; locationHint: string };
  totalCatalogCount: number;
  matches: PreviewMatch[];
  agentPrepPreview: string | null;
};

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** Score one job by the same role and place rules signed-in matching uses. Null when the role differs. */
export function scoreCandidate(job: Candidate, s: CvSignals): PreviewMatch | null {
  if (!/^https:\/\//i.test(job.url)) return null;
  const desired = s.roles.join(", ");
  const match = matchPosting(
    { title: job.title, location: job.location, workplace: job.workplace, compensation: job.compensation },
    profileDataSchema.parse({ location: s.city ?? "" }),
    preferencesSchema.parse({ desired_roles: desired.slice(0, 300) }),
  );
  const role = match.criteria.find((c) => c.topic === "Role")!;
  const place = match.criteria.find((c) => c.topic === "Location")!;
  if (role.result !== "meets" && role.result !== "partly") return null;
  const exact = titleHasRole(job.title, desired);
  const reasons = [exact ? "Matches your role" : "Related to your role"];
  const toCheck: string[] = [];

  let placePoints = 0;
  const inIndia = IN_INDIA.test(job.location ?? "");
  const remote = job.workplace === "remote" || /\bremote\b/i.test(job.location ?? "");
  if (place.result === "meets") {
    placePoints = 20;
    reasons.push(remote ? "Remote in India" : `In ${s.city}`);
  } else if (inIndia && !s.city) {
    placePoints = 20;
    reasons.push(remote ? "Remote in India" : "In India");
  } else if (remote) {
    placePoints = 8;
    reasons.push("Remote");
    toCheck.push("Check that they hire from India");
  } else if (inIndia) {
    placePoints = 8;
    toCheck.push(`Not in ${s.city}`);
  }
  if (job.skills.length) reasons.push(`Mentions ${list(job.skills.slice(0, 3))}${job.skills.length > 3 ? ` + ${job.skills.length - 3} more` : ""}`);
  else if (s.skills.length) toCheck.push("None of your listed skills are named in the ad");

  const rolePoints = exact ? 40 : role.result === "meets" ? 30 : 20;
  return {
    id: job.id, title: job.title, company: job.company, location: job.location, ats: job.provider, external_url: job.url,
    score: rolePoints + Math.min(job.skills.length, 5) * 8 + placePoints,
    matchReasons: reasons, toCheck,
  };
}

/** The five best open roles for this CV text. Throws when the job list cannot be read. */
export async function previewMatches(text: string): Promise<Preview> {
  const s = cvSignals(text);
  // The CV's own titles first, then other names for them ("COO"), up to what the database takes.
  const roleWords = [...s.roles, ...s.roles.flatMap(otherNames)].map((r) => r.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim()
    .replace(/^((senior|sr|junior|jr|lead|principal|staff|associate) )+(?=\S)/, "")).filter(Boolean);
  const { data, error } = await anonClient().rpc("preview_candidates", {
    p_secret: process.env.CRON_SECRET ?? "",
    p_roles: [...new Set(roleWords)].slice(0, MAX_ROLE_NAMES),
    p_cities: s.city ? CITY_NAMES[s.city] ?? [s.city.toLowerCase()] : [],
    p_skills: s.skills,
  });
  if (error) throw new Error(`preview_candidates failed: ${error.code ?? "unknown"}`);
  const { total, postings } = data as { total: number; postings: Candidate[] };

  const perCompany = new Map<string, number>();
  const seen = new Set<string>();
  const matches: PreviewMatch[] = [];
  // Array.sort is stable: equal scores keep the database's order (closest title, own city, newest).
  for (const m of postings.map((p) => scoreCandidate(p, s)).filter((m): m is PreviewMatch => m !== null).sort((a, b) => b.score - a.score)) {
    const company = m.company.toLowerCase();
    const same = `${company}|${m.title.toLowerCase()}`;
    if (seen.has(same) || (perCompany.get(company) ?? 0) >= MAX_PER_COMPANY) continue;
    seen.add(same);
    perCompany.set(company, (perCompany.get(company) ?? 0) + 1);
    matches.push(m);
    if (matches.length === PREVIEW_MATCHES) break;
  }

  // The skills these jobs ask for most come first; the rest keep the CV's order.
  const asked = new Map<string, number>();
  for (const p of postings) for (const k of p.skills) asked.set(k, (asked.get(k) ?? 0) + 1);
  const topSkills = [...s.skills].sort((a, b) => (asked.get(b) ?? 0) - (asked.get(a) ?? 0)).slice(0, 8);

  const top = matches[0];
  const topSkillsInAd = top ? postings.find((p) => p.id === top.id)!.skills.slice(0, 3) : [];
  return {
    extractedSummary: { detectedRoles: s.roles, topSkills, locationHint: s.city ? `${s.city}, or remote` : "India or remote (no city found in your CV)" },
    totalCatalogCount: total,
    matches,
    agentPrepPreview: !top ? null
      : topSkillsInAd.length ? `For ${top.title} at ${top.company}, your application would lead with ${list(topSkillsInAd)}, because your CV shows ${topSkillsInAd.length === 1 ? "it" : "them"} and the ad mentions ${topSkillsInAd.length === 1 ? "it" : "them"}.`
      : `For ${top.title} at ${top.company}, your application would lead with your experience in the same kind of role, because the ad names none of your listed skills.`,
  };
}
