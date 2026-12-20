import type { Preferences, ProfileData } from "@/lib/profile";
import { inWantedPlace, remoteAbroad, remoteInIndiaOnly, wantedPlaces, wantsSomewhere } from "./places";

export const ASSESSMENT_METHOD = "keyword_evidence_v3";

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
const REQ_HINT = /\b(experience|exp|knowledge|ability|proficien|familiar|degree|years|yrs|understanding|expertise|background|track record|skills?|acumen)\b/i;
/** A heading inside a posting ("Required Candidate profile", "Responsibilities:"), not something asked for. */
const HEADING = /^(?:(?:required|desired|preferred|ideal)\s+)?(?:candidate\s+profile|job\s+description|role\s+(?:&|and)\s+responsibilities|responsibilities|requirements|qualifications|key\s+skills|about\s+(?:the\s+)?(?:role|company|us|job)|what\s+you(?:'ll|\s+will)\s+do|who\s+you\s+are)\s*:?$/i;

/** Pull requirement-like lines out of a pasted job description. */
export function extractRequirements(description: string): string[] {
  const lines = description.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  let reqs = lines.filter((l) => BULLET.test(l)).map((l) => l.replace(BULLET, "").trim());
  if (reqs.length < 3) {
    const sentences = description.split(/(?<=[.;])\s+|\n+/).map((s) => s.trim()).filter((s) => !HEADING.test(s));
    reqs = [...reqs, ...sentences.filter((s) => REQ_HINT.test(s) && s.length < 300)];
    // A short posting with no bullets (common on Naukri) states what it wants in plain sentences: check each one.
    if (reqs.length < 3) reqs = [...reqs, ...sentences.filter((s) => s.length >= 20 && s.length < 400)];
  }
  // The same line can arrive twice (once as a bullet, once as a sentence); compare without bullets or punctuation.
  const key = (r: string) => r.replace(BULLET, "").toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
  const seen = new Set<string>();
  return reqs.map((r) => r.replace(BULLET, "").trim())
    .filter((r) => r.length >= 8 && !seen.has(key(r)) && seen.add(key(r))).slice(0, 30);
}

// Words in a "years" line that say nothing about the field itself.
const YEARS_FILLER = new Set(["minimum", "min", "atleast", "over", "more", "than", "total", "overall", "professional", "industry", "hands", "hands-on", "post", "qualification"]);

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

  // loose: match word roots ("management" ~ "manager"), used only to name related evidence, never to award a strength.
  const root = (t: string) => t.slice(0, 6);
  const evidenceFor = (req: string, reqTerms: string[], loose = false) => {
    const lowerReq = req.toLowerCase();
    const reqRoots = reqTerms.map(root);
    return sources
      .map((s) => {
        const overlap = loose ? s.terms.map(root).filter((t, i, a) => a.indexOf(t) === i && reqRoots.includes(t)).length : s.terms.filter((t) => reqTerms.includes(t)).length;
        const phrase = s.fact_id === null && lowerReq.includes(s.text.slice(7).toLowerCase()) ? 2 : 0;
        return { s, score: overlap + phrase };
      })
      .filter((x) => x.score >= Math.min(2, reqTerms.length))
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
  };

  let yearsShortBy = 0;
  for (const req of reqs) {
    const years = req.match(YEARS);
    if (years) {
      const need = Number(years[1]);
      // What the years are *in*: "5+ years of Kubernetes engineering" → kubernetes, engineering.
      const field = terms(req.replace(YEARS, " ")).filter((t) => !YEARS_FILLER.has(t));
      if (profile.years_experience === null) {
        result.unknowns.push({ topic: req, note: "Your approved profile has no years of experience, so this cannot be checked." });
      } else if (profile.years_experience < need) {
        yearsShortBy = Math.max(yearsShortBy, need - profile.years_experience);
        result.gaps.push({ requirement: req, note: `Asks for ${need}+ years; your approved profile shows about ${profile.years_experience} in total.` });
      } else if (field.length === 0) {
        result.strengths.push({ requirement: req, evidence: [{ fact_id: null, text: `About ${profile.years_experience} years of total experience in your approved profile.` }] });
      } else {
        // Total years are not years in this field. Never count them as meeting a specialist requirement.
        const found = evidenceFor(req.replace(YEARS, " "), field, true);
        if (found.length > 0) {
          result.unknowns.push({
            topic: req,
            note: `You have about ${profile.years_experience} years in total and related evidence (${found.map(({ s }) => `"${s.text.length > 80 ? `${s.text.slice(0, 77).trimEnd()}...` : s.text}"`).join(", ")}), but your profile does not say how many of those years were in this area.`,
          });
        } else {
          result.gaps.push({ requirement: req, note: `Not found in your approved profile wording. Your ${profile.years_experience} years in total may not be in this area.` });
        }
      }
      continue;
    }
    const reqTerms = terms(req);
    if (reqTerms.length === 0) continue;
    const scored = evidenceFor(req, reqTerms);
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
  // Where the candidate wants to work comes first; where they live is only a fallback.
  const wantedText = prefs.locations.trim() || profile.location.trim();
  const wanted = wantedPlaces(wantedText);
  if (!jobLoc) {
    result.unknowns.push({ topic: "Location", note: "The job has no location. Check it on the employer's page." });
  } else if (/remote/i.test(jobLoc) && remoteAbroad(jobLoc) && remoteInIndiaOnly(wantedText) && !inWantedPlace(jobLoc, wanted)) {
    result.gaps.push({ requirement: `Location: ${jobLoc}`, note: `Remote, based in ${remoteAbroad(jobLoc)}. You chose remote in India.` });
  } else if (/remote/i.test(jobLoc)) {
    result.unknowns.push({ topic: "Location", note: "Remote roles are not always open to candidates in India. Check eligibility." });
  } else if (inWantedPlace(jobLoc, wanted)) {
    result.strengths.push({ requirement: `Location: ${jobLoc}`, evidence: [{ fact_id: null, text: prefs.locations.trim() ? `Matches your preferred locations (${wantedText})` : `Matches where you live (${wantedText}); you have not set preferred locations` }] });
  } else if (wantsSomewhere(wanted)) {
    result.gaps.push({ requirement: `Location: ${jobLoc}`, note: prefs.locations.trim() ? `Not in your preferred locations (${wantedText}).` : `Not where you live (${wantedText}), and you have not set preferred locations.` });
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

export type FitScore = { percent: number; label: "Strong match" | "Partial match" | "Low match"; matched: number; checked: number };

/**
 * One headline for a fit check: the share of the job's checked requirements that your approved facts show.
 * Unknowns are left out. Null when nothing could be checked.
 */
export function fitScore(a: Pick<Assessment, "strengths" | "gaps">): FitScore | null {
  const matched = a.strengths.length;
  const checked = matched + a.gaps.length;
  if (checked === 0) return null;
  const percent = Math.round((matched / checked) * 100);
  return { percent, label: fitLabel(percent), matched, checked };
}

/** "Strong match", "Partial match" or "Low match" for a fit %. */
export const fitLabel = (percent: number): FitScore["label"] => (percent >= 70 ? "Strong match" : percent >= 40 ? "Partial match" : "Low match");
