import type { Preferences, ProfileData } from "@/lib/profile";

export const ASSESSMENT_METHOD = "keyword_evidence_v1";

export type JobInput = { title: string; company: string; location: string | null; description: string };
export type Evidence = { fact_id: string | null; text: string };
export type Assessment = {
  method: typeof ASSESSMENT_METHOD;
  strengths: { requirement: string; evidence: Evidence[] }[];
  gaps: { requirement: string; note: string }[];
  unknowns: { topic: string; note: string }[];
  stretch: { is_stretch: boolean; note: string };
  requirements_found: number;
};

const STOP = new Set(
  ("a an and or the to of in on for with by at as is are be will you your our we us this that from into " +
    "across within using use able ability strong good excellent proven experience experienced knowledge " +
    "understanding skills skill working work years year plus etc including such like least must should " +
    "have has having can who what role team teams other related relevant similar preferred required " +
    "requirement requirements responsibilities responsible ideal candidate job based")
    .split(" "),
);

export function terms(text: string): string[] {
  return [...new Set(
    text.toLowerCase().replace(/[^a-z0-9+#./ ]/g, " ").split(/\s+/)
      .map((t) => t.replace(/^[./]+|[./]+$/g, ""))
      .filter((t) => t.length > 2 && !STOP.has(t) && !/^\d+$/.test(t)),
  )];
}

const BULLET = /^\s*([•●▪◦‣\-–*·]|\d+[.)])\s+/;
const REQ_HINT = /\b(experience|knowledge|ability|proficien|familiar|degree|years|understanding|expertise|background|track record|skills?)\b/i;

/** Pull requirement-like lines out of a pasted job description. */
export function extractRequirements(description: string): string[] {
  const lines = description.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  let reqs = lines.filter((l) => BULLET.test(l)).map((l) => l.replace(BULLET, "").trim());
  if (reqs.length < 3) {
    const sentences = description.split(/(?<=[.;])\s+|\n+/).map((s) => s.trim());
    reqs = [...reqs, ...sentences.filter((s) => REQ_HINT.test(s) && s.length < 300)];
  }
  const seen = new Set<string>();
  return reqs.filter((r) => r.length >= 8 && !seen.has(r.toLowerCase()) && seen.add(r.toLowerCase())).slice(0, 30);
}

const YEARS = /(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*(\d{1,2})?\s*\+?\s*years?/i;

export function assessFit(profile: ProfileData, prefs: Preferences, job: JobInput): Assessment {
  const result: Assessment = {
    method: ASSESSMENT_METHOD,
    strengths: [],
    gaps: [],
    unknowns: [],
    stretch: { is_stretch: false, note: "" },
    requirements_found: 0,
  };
  const reqs = extractRequirements(job.description);
  result.requirements_found = reqs.length;
  if (reqs.length === 0) {
    result.unknowns.push({
      topic: "Requirements",
      note: "No clear requirements found in the job description. Paste the full description to get a useful check.",
    });
  }

  const sources: { fact_id: string | null; text: string; terms: string[] }[] = [
    ...profile.facts.map((f) => ({ fact_id: f.id, text: f.text, terms: terms(f.text) })),
    ...profile.skills.map((s) => ({ fact_id: null, text: `Skill: ${s}`, terms: terms(s) })),
  ];

  let yearsShortBy = 0;
  for (const req of reqs) {
    const years = req.match(YEARS);
    if (years) {
      const need = Number(years[1]);
      if (profile.years_experience === null) {
        result.unknowns.push({ topic: req, note: "Your approved profile has no years of experience, so this cannot be checked." });
      } else if (profile.years_experience >= need) {
        result.strengths.push({ requirement: req, evidence: [{ fact_id: null, text: `About ${profile.years_experience} years of total experience in your approved profile. Check how much of it matches this kind of role.` }] });
      } else {
        yearsShortBy = Math.max(yearsShortBy, need - profile.years_experience);
        result.gaps.push({ requirement: req, note: `Asks for ${need}+ years; your approved profile shows about ${profile.years_experience}.` });
      }
      continue;
    }
    const reqTerms = terms(req);
    if (reqTerms.length === 0) continue;
    const lowerReq = req.toLowerCase();
    const scored = sources
      .map((s) => {
        const overlap = s.terms.filter((t) => reqTerms.includes(t)).length;
        const phrase = s.fact_id === null && lowerReq.includes(s.text.slice(7).toLowerCase()) ? 2 : 0;
        return { s, score: overlap + phrase };
      })
      .filter((x) => x.score >= Math.min(2, reqTerms.length))
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
    if (scored.length > 0) {
      result.strengths.push({ requirement: req, evidence: scored.map(({ s }) => ({ fact_id: s.fact_id, text: s.text })) });
    } else {
      result.gaps.push({
        requirement: req,
        note: "Not found in your approved profile wording. You may still have this; add evidence to your profile if you do.",
      });
    }
  }

  // Location: compare only what both sides actually state.
  const jobLoc = (job.location ?? "").trim();
  const wanted = [prefs.locations, profile.location].join(" ").toLowerCase();
  if (!jobLoc) {
    result.unknowns.push({ topic: "Location", note: "The job has no location. Check it on the employer's page." });
  } else if (/remote/i.test(jobLoc)) {
    result.unknowns.push({ topic: "Location", note: "Remote roles are not always open to candidates in India. Check eligibility." });
  } else if (wanted.trim() && terms(jobLoc).some((t) => wanted.includes(t))) {
    result.strengths.push({ requirement: `Location: ${jobLoc}`, evidence: [{ fact_id: null, text: "Matches your location preferences" }] });
  } else if (wanted.trim()) {
    result.gaps.push({ requirement: `Location: ${jobLoc}`, note: "Not in your stated locations." });
  } else {
    result.unknowns.push({ topic: "Location", note: "Add preferred locations to your profile to check this." });
  }

  if (!/\b(ctc|lpa|salary|₹|inr|compensation|pay)\b/i.test(job.description)) {
    result.unknowns.push({ topic: "Compensation", note: "The description does not state pay." });
  }

  const checked = result.strengths.length + result.gaps.length;
  const ratio = checked === 0 ? 0 : result.strengths.length / checked;
  if (yearsShortBy > 0 && yearsShortBy <= 2) {
    result.stretch = { is_stretch: true, note: `A stretch role: about ${yearsShortBy} year(s) short of the stated experience, which employers sometimes flex on.` };
  } else if (checked > 0 && ratio >= 0.3 && ratio < 0.6) {
    result.stretch = { is_stretch: true, note: "A stretch role: some requirements are not shown in your profile yet." };
  }
  return result;
}
