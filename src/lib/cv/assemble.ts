/**
 * A complete CV assembled only from an approved profile version and, optionally, the accepted
 * lines of one approved CV wording sheet. Nothing is stored or changed: the same inputs always
 * give the same CV, so every version can be downloaded again exactly.
 *
 * A wording change replaces a profile line only when its "original" is exactly that line's text.
 * A new line (no original) goes after the last profile line it cites. Anything that cannot be
 * placed that way is returned in `unplaced` and left out; it is never guessed into the CV.
 */
import type { Fact, ProfileData } from "@/lib/profile";
import { describeRole, groupEducation, groupExperience, sectionOf, type Role } from "@/lib/profile-display";

export type WordingChange = { original: string; proposed: string; fact_ids: string[] };
export type CvLine = { text: string; changed: boolean };
export type CvRole = { role: Role | null; lines: CvLine[] };
export type CvDocument = {
  name: string;
  headline: string;
  contact: string[];
  summary: CvLine[];
  experience: CvRole[];
  education: { text: string; sub: string; dates: string }[];
  certifications: CvLine[];
  skills: string[];
  applied: number;
  unplaced: WordingChange[];
};

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

type Placed = Fact & { changed: boolean };

/** Apply accepted wording changes to the profile's facts, in order. */
export function applyChanges(facts: Fact[], changes: WordingChange[]): { facts: Placed[]; applied: number; unplaced: WordingChange[] } {
  const out: Placed[] = facts.map((f) => ({ ...f, changed: false }));
  const unplaced: WordingChange[] = [];
  let applied = 0;
  let added = 0;
  for (const c of changes) {
    const proposed = norm(c.proposed);
    if (!proposed) continue;
    if (norm(c.original)) {
      const i = out.findIndex((f) => !f.changed && norm(f.text) === norm(c.original));
      if (i === -1) {
        unplaced.push(c);
        continue;
      }
      out[i] = { ...out[i], text: proposed, changed: true };
      applied++;
      continue;
    }
    // A new line: after the last cited fact, in that fact's section (same kind, so it groups there).
    const at = Math.max(-1, ...c.fact_ids.map((id) => out.findIndex((f) => f.id === id)));
    if (at === -1) {
      unplaced.push(c);
      continue;
    }
    const anchor = out[at];
    let after = at;
    if (sectionOf(anchor.kind) === "experience") {
      // Under the role the cited line belongs to: after that role's last line, never inside its heading.
      const group = groupExperience(out).find((g) => g.head.includes(anchor) || g.lines.includes(anchor));
      const last = group ? (group.lines.at(-1) ?? group.head.at(-1)) : undefined;
      if (last) after = out.indexOf(last);
    }
    const kind: Fact["kind"] = anchor.kind === "experience" ? "achievement" : anchor.kind;
    out.splice(after + 1, 0, { id: `N${++added}`, kind, text: proposed, changed: true });
    applied++;
  }
  return { facts: out, applied, unplaced };
}

export function assembleCv(profile: ProfileData, changes: WordingChange[] = []): CvDocument {
  const { facts, applied, unplaced } = applyChanges(profile.facts, changes);
  const line = (f: Placed): CvLine => ({ text: norm(f.text), changed: f.changed });
  const of = (kind: Fact["kind"]) => facts.filter((f) => f.kind === kind);

  const experience: CvRole[] = groupExperience(facts).map((g) => ({
    role: g.role ?? (g.head.length ? describeRole(g.head.map((f) => f.text)) : null),
    lines: g.lines.map(line),
  }));
  const skillFacts = facts.filter((f) => sectionOf(f.kind) === "skills").map((f) => norm(f.text));
  const skills = [...new Map([...profile.skills, ...skillFacts].map((s) => [s.toLowerCase(), s.trim()])).values()].filter(Boolean);

  return {
    name: norm(profile.full_name),
    headline: norm(profile.headline),
    contact: [profile.email, profile.phone, profile.location].map(norm).filter(Boolean),
    summary: of("summary").map(line),
    experience: experience.filter((r) => r.role || r.lines.length),
    education: groupEducation(of("education").map((f) => norm(f.text))).filter((e) => e.text || e.sub || e.dates),
    certifications: of("certification").map(line),
    skills,
    applied,
    unplaced,
  };
}

/** The CV as plain text, in reading order. */
export function cvText(cv: CvDocument): string {
  const out: string[] = [];
  if (cv.name) out.push(cv.name);
  if (cv.headline) out.push(cv.headline);
  if (cv.contact.length) out.push(cv.contact.join(" · "));
  const section = (title: string, body: string[]) => {
    if (body.length) out.push("", title.toUpperCase(), ...body);
  };
  section("Summary", cv.summary.map((l) => l.text));
  section("Experience", cv.experience.flatMap((r, i) => [
    ...(i > 0 ? [""] : []),
    ...(r.role ? [[r.role.title, r.role.where].filter(Boolean).join(", ") + (r.role.dates ? ` (${r.role.dates})` : "")] : []),
    ...r.lines.map((l) => `• ${l.text}`),
  ]));
  section("Education", cv.education.map((e) => [e.text, e.sub].filter(Boolean).join(", ") + (e.dates ? ` (${e.dates})` : "")));
  section("Certifications", cv.certifications.map((l) => `• ${l.text}`));
  section("Skills", cv.skills.length ? [cv.skills.join(", ")] : []);
  return out.join("\n") + "\n";
}
