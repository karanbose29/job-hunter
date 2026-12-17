/**
 * Starting drafts for application answers and messages, built only from the approved profile
 * and the job. Facts are quoted word for word, never reworded or extended; anything the profile
 * does not say is left as a [bracketed] gap for the candidate to fill. Nothing here sends anything.
 */
import type { Fact, Preferences, ProfileData } from "@/lib/profile";

export const DRAFT_KINDS = ["outreach", "follow_up", "thank_you"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export const DRAFT_LABEL: Record<DraftKind, string> = { outreach: "Introduction before applying", follow_up: "Follow-up after applying", thank_you: "Thank-you after an interview" };

export type Draft = { subject: string; body: string; fact_ids: string[] };
export type JobFacts = { title: string; company: string };

/** Gaps a draft leaves for the candidate, written as [like this]. */
export const GAP = /\[[^\]\n]{1,80}\]/g;
export const gapsIn = (text: string) => [...new Set(text.match(GAP) ?? [])];
/** Text split into plain runs and [gaps], so a preview can mark the gaps. */
export function gapParts(text: string): { text: string; gap: boolean }[] {
  return text.split(/(\[[^\]\n]{1,80}\])/).filter(Boolean).map((t) => ({ text: t, gap: /^\[[^\]\n]{1,80}\]$/.test(t) }));
}

const sentence = (s: string) => {
  const t = s.trim().replace(/\s+/g, " ");
  return /[.!?]$/.test(t) ? t : `${t}.`;
};
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/**
 * The facts to mention: those the fit check found as evidence for this job, if any, otherwise
 * the first achievements. At most two, so messages stay short.
 */
export function pickFacts(profile: Pick<ProfileData, "facts">, evidenceIds: string[] = []): Fact[] {
  const byId = new Map(profile.facts.map((f) => [f.id, f]));
  const fromCheck = [...new Set(evidenceIds)].map((id) => byId.get(id)).filter((f): f is Fact => !!f && f.kind !== "education");
  const pool = fromCheck.length ? fromCheck : profile.facts.filter((f) => f.kind === "achievement");
  return pool.slice(0, 2);
}

function signature(profile: ProfileData) {
  return [profile.full_name || "[your name]", profile.phone, profile.email].filter(Boolean).join("\n");
}

export function buildDraft(kind: DraftKind, profile: ProfileData, job: JobFacts, evidenceIds: string[] = []): Draft {
  const facts = pickFacts(profile, evidenceIds);
  const role = `${job.title} role at ${job.company}`;
  const headline = profile.headline ? lowerFirst(profile.headline) : "[what you do now]";
  const evidence = facts.length
    ? facts.map((f) => `- ${sentence(f.text)}`).join("\n")
    : "- [one thing you have done that fits this role, in your own words]";
  const ids = facts.map((f) => f.id);
  if (kind === "outreach") {
    return {
      subject: `${job.title}: introduction from ${profile.full_name || "[your name]"}`,
      body: `Hello [name],\n\nI'm a ${headline} and I'm interested in the ${role}. ${facts.length === 1 ? "One thing" : "Two things"} from my experience that ${facts.length === 1 ? "seems" : "seem"} relevant:\n\n${evidence}\n\nWould you be open to a short conversation about the role? I'm happy to share my CV.\n\nThank you,\n${signature(profile)}`,
      fact_ids: ids,
    };
  }
  if (kind === "follow_up") {
    return {
      subject: `Following up: ${job.title} application`,
      body: `Hello [name],\n\nI applied for the ${role} on [date you applied] and wanted to check on its status. I'm still very interested. In particular:\n\n${evidence}\n\nIf it would help, I'm glad to send anything else you need.\n\nThank you,\n${signature(profile)}`,
      fact_ids: ids,
    };
  }
  return {
    subject: `Thank you: ${job.title} interview`,
    body: `Hello [name],\n\nThank you for speaking with me on [day] about the ${role}. I enjoyed hearing about [something from the conversation].\n\nI'm keen on the role. [One thing you discussed that you want to reinforce.]\n\nBest regards,\n${signature(profile)}`,
    fact_ids: [],
  };
}

export type StarterAnswer = { question: string; answer: string; fact_ids: string[] };

/** Common application questions, with answers started from the approved profile where it says enough. */
export function starterAnswers(profile: ProfileData, prefs: Preferences): StarterAnswer[] {
  const summary = profile.facts.filter((f) => f.kind === "summary");
  const wins = profile.facts.filter((f) => f.kind === "achievement").slice(0, 2);
  const about = [
    profile.headline ? sentence(`I'm a ${lowerFirst(profile.headline)}`) : "[What you do now, in one line.]",
    ...summary.map((f) => sentence(f.text)),
    ...wins.map((f) => sentence(f.text)),
  ].join(" ");
  return [
    { question: "Tell us about yourself", answer: about, fact_ids: [...summary, ...wins].map((f) => f.id) },
    { question: "What is your notice period?", answer: prefs.notice_period ? sentence(prefs.notice_period) : "[Your notice period.]", fact_ids: [] },
    { question: "What are your salary expectations?", answer: prefs.salary_preference ? sentence(prefs.salary_preference) : "[Your expected pay, with currency.]", fact_ids: [] },
    { question: "Where do you want to work?", answer: [prefs.locations, prefs.work_arrangement && prefs.work_arrangement !== "any" ? `${prefs.work_arrangement === "onsite" ? "on site" : prefs.work_arrangement} preferred` : ""].filter(Boolean).join(", ") || "[Preferred locations and work arrangement.]", fact_ids: [] },
    { question: "Why are you looking for a new role?", answer: "[In your own words.]", fact_ids: [] },
    { question: "Why do you want to work here?", answer: "[Specific to each company; keep a version here to adapt.]", fact_ids: [] },
  ];
}

/** A mailto: link that opens the candidate's own email app with the draft, addressed to one of their contacts or no one. They send it themselves. */
export function mailtoHref(subject: string, body: string, to = ""): string {
  return `mailto:${to ? encodeURIComponent(to).replace(/%40/g, "@") : ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

const NO_PROFILE: ProfileData = { full_name: "", email: "", phone: "", headline: "", location: "", years_experience: null, skills: [], facts: [] };

/** One message for one application: the candidate's saved text where there is one, otherwise a fresh start from the approved profile. */
export function resolveDraft(kind: DraftKind, own: { subject: string; body: string; updated_at: string } | undefined, profile: ProfileData | null, job: JobFacts, evidenceIds: string[] = []) {
  if (own) return { kind, subject: own.subject, body: own.body, saved: true, updated_at: own.updated_at as string | null, fact_ids: [] as string[] };
  const d = buildDraft(kind, profile ?? NO_PROFILE, job, profile ? evidenceIds : []);
  return { kind, subject: d.subject, body: d.body, saved: false, updated_at: null as string | null, fact_ids: d.fact_ids };
}
