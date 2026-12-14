import "server-only";
import { z } from "zod";
import { checkAims, checkClaims, checkTense, sameWording, tenseRules } from "@/lib/ai/handoff";
import type { HuntDeps } from "./hunt";
import { skillsIn } from "@/lib/fit/match";
import { profileDataSchema, type Fact, type ProfileData } from "@/lib/profile";
import { groupExperience, PROJECTS_HEADING, isRoleLine, type RoleGroup } from "@/lib/profile-display";
import { addSkills, AMBIGUOUS_SKILLS, BUILT_IN_SKILLS, cvTextOf, MAX_SKILL_LENGTH, MAX_SKILLS, skillsForWork } from "@/lib/skills";
import { ADAPT_RUN, countedRun, currentEngine, HuntUpstreamError, QuotaExceededError } from "./hunt";
import { getApprovedProfile, updateCvData } from "./profile";
import { UserError, type Ctx } from "./types";

/**
 * Improve CV: bring an approved profile up to date from four short questions.
 *
 * - Employers, job titles, dates, skills and certifications are only ever what the candidate typed:
 *   this module writes them, never the AI. The AI suggests wording for single bullets, and each
 *   suggestion names the line and the answers it is based on.
 * - A suggestion that says something its sources do not (a number, name, tool or qualification) is
 *   left out. One that may overstate (led, grew) is shown unticked with the reason.
 * - Nothing is saved until the candidate applies it. Applying runs the same merge and the same
 *   checks again on the server, so what the browser sends back is never trusted.
 * - It works without an AI: the candidate's own words are merged as written.
 *
 * A reworded CV counts as a quarter of a run: only changed lines are sent back, so it costs far
 * less than preparing an application.
 */

// ---------- answers ----------

const HIGHLIGHTS_MAX = 12;
const line = (max: number) => z.string().trim().max(max);

export const improveSchema = z.object({
  /** A new job, or the one they already have with new results (same title and employer as on the CV). */
  recentRole: z.object({
    company: line(80).min(1, "Add the employer."),
    title: line(80).min(1, "Add the job title."),
    /** "Jan 2024" or "2024". Not needed for a job already on the CV. */
    startDate: line(30).default(""),
    isCurrent: z.boolean(),
    endDate: line(30).default(""),
    /** One result per line. */
    highlights: line(4000).default(""),
  }).nullable().default(null),
  /** When the job the CV calls current ended, if it did. */
  previousRoleEnd: line(30).default(""),
  newSkills: z.array(z.string().trim().min(1).max(MAX_SKILL_LENGTH)).max(40).default([]),
  targetRoleFocus: line(200).default(""),
  extraNotes: line(4000).default(""),
});
export type ImproveInput = z.infer<typeof improveSchema>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Month = { text: string; n: number };

/** "Jan 2024", "january 2024", "01/2024", "2024-01" or "2024" → its CV spelling, and a number to sort by. */
export function readMonth(text: string): Month | null {
  const t = text.trim();
  const year = /\b((?:19|20)\d{2})\b/.exec(t)?.[1];
  if (!year) return null;
  const rest = t.replace(year, "").replace(/[\s,./-]+/g, "").toLowerCase();
  if (!rest) return { text: year, n: Number(year) * 12 };
  const m = /^\d{1,2}$/.test(rest) ? Number(rest) - 1 : /^[a-z]{3,9}$/.test(rest) ? MONTHS.findIndex((x) => rest.startsWith(x.toLowerCase())) : -1;
  return m >= 0 && m < 12 ? { text: `${MONTHS[m]} ${year}`, n: Number(year) * 12 + m } : null;
}

const linesOf = (text: string) => text.split("\n").map((l) => l.replace(/^\s*(?:[-•*–]|\d+[.)])\s+/, "").replace(/\s+/g, " ").trim()).filter(Boolean);

/** What the candidate typed, as numbered lines a suggestion can cite: H for results in the job, N for notes. */
type Said = { id: string; text: string };
function saidIn(input: ImproveInput): { highlights: Said[]; notes: Said[] } {
  const number = (prefix: string, text: string, what: string): Said[] => {
    const lines = linesOf(text);
    if (lines.length > HIGHLIGHTS_MAX) throw new UserError(`Keep to ${HIGHLIGHTS_MAX} ${what}, one per line.`);
    if (lines.some((l) => l.length > 600)) throw new UserError("Keep each line under 600 characters.");
    return lines.map((t, i) => ({ id: `${prefix}${i + 1}`, text: t }));
  };
  return { highlights: number("H", input.recentRole?.highlights ?? "", "results"), notes: number("N", input.extraNotes, "notes") };
}

// ---------- keywords, without AI ----------

export type Keyword = { skill: string; jobs: number };
const KEYWORDS_MAX = 10;

/**
 * Skills employers ask for that the candidate's CV does not mention: first those in the most of
 * their matched postings, then those usual for the work they want. Only offered; the candidate
 * ticks the ones they have.
 */
export function missingKeywords(profile: ProfileData, postings: string[], work: string): Keyword[] {
  const have = new Set([...profile.skills, ...skillsIn(cvTextOf(profile), BUILT_IN_SKILLS)].map((s) => s.toLowerCase()));
  const wanted = BUILT_IN_SKILLS.filter((s) => !have.has(s.toLowerCase()));
  const count = new Map<string, number>();
  for (const text of postings) {
    for (const s of skillsIn(text, wanted.filter((x) => !AMBIGUOUS_SKILLS.has(x)))) count.set(s, (count.get(s) ?? 0) + 1);
  }
  const asked = [...count].map(([skill, jobs]) => ({ skill, jobs })).sort((a, b) => b.jobs - a.jobs);
  const usual = skillsForWork(work, profile.skills).filter((s) => !have.has(s.toLowerCase()) && !count.has(s)).map((skill) => ({ skill, jobs: 0 }));
  return [...asked, ...usual].slice(0, KEYWORDS_MAX);
}

/** The text of the candidate's newest open matches, for missingKeywords. */
export async function matchedPostings(ctx: Ctx): Promise<string[]> {
  const res = await ctx.supabase.from("found_jobs").select("title, department, summary, catalog_jobs(details)")
    .eq("user_id", ctx.userId).is("dismissed_at", null).is("gone_at", null).in("match_level", ["meets", "partly"])
    .order("first_seen_at", { ascending: false }).limit(60);
  if (res.error) throw new Error("load matches: " + res.error.message);
  type Row = { title: string; department: string | null; summary: string; catalog_jobs: { details: string } | null };
  return ((res.data ?? []) as unknown as Row[]).map((r) => [r.title, r.catalog_jobs?.details || [r.department, r.summary].filter(Boolean).join("\n")].join("\n"));
}

// ---------- the roles on the CV ----------

type Group = RoleGroup<Fact>;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const isCurrent = (g: Group) => /\bnow$/i.test(g.role?.dates ?? "");
export type RoleRef = { title: string; company: string };

/** The job the CV says the candidate has now, if it says so. */
export function currentRole(profile: ProfileData): RoleRef | null {
  const g = groupExperience(profile.facts).find(isCurrent);
  return g?.role?.title && g.role.where ? { title: g.role.title, company: g.role.where } : null;
}

/** The same title at the same employer. "Lumen" matches "Lumen, Bengaluru" but not "Lumenex". */
function findRole(groups: Group[], role: RoleRef): Group | undefined {
  return groups.find((g) => g.role && norm(g.role.title) === norm(role.title) && `${norm(g.role.where)} `.startsWith(`${norm(role.company)} `));
}

function roleMonths(dates: string): Month | null {
  const m = /(?:[A-Za-z]{3,9}\.?\s*)?(?:19|20)\d{2}/.exec(dates);
  return m && (readMonth(m[0].replace(".", "")) ?? readMonth(m[0].replace(/\D/g, "")));
}

/** Which heading every line sits under. A merge must never move an existing line to another job. */
const layout = (facts: Fact[], ids: Set<string>) =>
  groupExperience(facts).flatMap((g) => {
    const head = g.head.map((f) => f.id).join("+");
    return [...g.head.map((f) => [f.id, "heading"]), ...g.lines.map((f) => [f.id, head])];
  }).filter(([id]) => ids.has(id)).map((x) => x.join(":")).sort().join("|");

/** Whether a fact reads as a line under a job, not as a heading of its own. */
const isLine = (facts: Fact[], fact: Fact) => groupExperience(facts).some((g) => g.lines.some((f) => f.id === fact.id));

// ---------- the AI's reply ----------

const ids = z.preprocess((v) => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string").flatMap((x) => x.toUpperCase().match(/\b[HN]\d+\b/g) ?? []), z.array(z.string()).max(20));
const updatedSchema = z.object({ fact_id: z.string().trim().toUpperCase().regex(/^F\d+$/), text: z.string().trim().min(1).max(600), uses: ids });
const newSchema = z.object({ under: z.string().trim().toUpperCase().regex(/^(F\d+|NEW|CERT)$/), text: z.string().trim().min(1).max(600), uses: ids });
/** Suggestions that do not have the expected form are skipped, so one bad line does not lose the rest. */
const each = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (Array.isArray(v) ? v : []).slice(0, 40).flatMap((x) => { const r = schema.safeParse(x); return r.success ? [r.data] : []; }), z.array(z.custom<z.output<T>>()));
export const replySchema = z.object({ updated_bullets: each(updatedSchema), new_bullets: each(newSchema) });
export type ImproveReply = z.infer<typeof replySchema>;
const NO_REPLY: ImproveReply = { updated_bullets: [], new_bullets: [] };

export function parseReply(raw: string): ImproveReply | null {
  try {
    const json = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    return replySchema.parse(json);
  } catch {
    return null;
  }
}

// ---------- grounding ----------

const numbersIn = (t: string) => new Set((t.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "")));
const NUMBER_WORD = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|dozens?|hundreds?|thousands?|millions?|billions?|lakhs?|crores?|half|twice|doubled|tripled|quadrupled)\b/gi;
// "Responsible for managing" supports "Managed". Titles (manager) and nouns (lead generation, direct sales) support nothing.
const VERBS: [RegExp, string][] = [
  [/\bmanag(e|es|ed|ing)\b/i, "manage managed managing"], [/\b(leading|led)\b/i, "lead led leading"],
  [/\b(owns|owned|owning)\b/i, "own owned"], [/\b(headed|heading)\b/i, "head headed"],
  [/\b(directed|directing)\b/i, "direct directed"], [/\bsupervis(e|es|ed|ing)\b/i, "supervise supervised"], [/\bovers(ee|ees|aw|eeing)\b/i, "oversee oversaw"],
];
const PAST = /^(\p{L}+ed|led|built|ran|won|grew|cut|drove|wrote|set|made|took|held|kept|brought|sold|taught|oversaw|sent|began|chose|found|rebuilt|rewrote|undertook|put|gave|got|spoke|co-?\p{L}+ed)$/iu;

/**
 * Compare a suggested bullet with the words it is based on. `null` means it says something those
 * words do not, so it is left out; otherwise the points the candidate should check first.
 */
export function ground(text: string, support: string, skills: string[]): string[] | null {
  // A line that reads as a job heading would add an employer.
  if (text.includes("|") || isRoleLine(text)) return null;
  const said = [support, ...VERBS.filter(([re]) => re.test(support)).map(([, forms]) => forms)].join("\n");
  const lower = said.toLowerCase();
  const has = numbersIn(support);
  if ([...numbersIn(text)].some((n) => !has.has(n))) return null;
  if ((text.match(NUMBER_WORD) ?? []).some((w) => !new RegExp(`\\b${w}\\b`, "i").test(support))) return null;
  // A name can hide in the first word, where every line has a capital: it must be theirs, or a verb.
  const first = /^[\p{L}\p{N}-]+/u.exec(text)?.[0] ?? "";
  if (!PAST.test(first) && !lower.includes(first.toLowerCase())) return null;

  const mine = skillsIn(text, [...skills, ...BUILT_IN_SKILLS.filter((s) => !AMBIGUOUS_SKILLS.has(s))]);
  const supported = new Set(skillsIn(said, mine));
  const own = new Set(skills.map((s) => s.toLowerCase()));
  const extra = mine.filter((s) => !supported.has(s));
  if (extra.some((s) => !own.has(s.toLowerCase()))) return null;

  const checks = checkClaims(text, ["F1"], [{ id: "F1", kind: "achievement", text: said }], extra);
  if (checks.some((c) => c.severity === "block" || /^(Numbers|Names|Qualifications) /.test(c.message))) return null;
  const aims = checkAims(text, ["F1"], [{ id: "F1", kind: "achievement", text: said }]);
  const after = numbersIn(text);
  const lost = [...has].filter((n) => !after.has(n));
  return [
    ...[...checks, ...aims].map((c) => c.message.replace("Purpose or result not in the cited facts", "Purpose or result you did not give").replace("It may come from the job ad, so keep it", "Keep it")
      .replace("not in the cited facts", "you did not use").replace("A cited fact contains", "Your line contains")),
    ...(extra.length ? [`Mentions ${extra.join(", ")}, which your own line does not. Keep it only if you used ${extra.length > 1 ? "them" : "it"} there.`] : []),
    ...(lost.length ? [`Leaves out a number you gave: ${lost.join(", ")}.`] : []),
  ];
}

// ---------- merging ----------

export type BulletChange = { key: string; role: string; before: string; after: string; notes: string[]; warnings: string[] };
export type AddedRole = { title: string; company: string; dates: string; existing: boolean; lines: string[] };
export type Improvement = {
  addedRoles: AddedRole[];
  /** Suggested wording, each accepted or not by its key: for lines on the CV, and for what was typed in the form. */
  updatedBullets: BulletChange[];
  addedCertifications: string[];
  addedSkills: string[];
  updatedGraph: ProfileData;
  /** The keys included in updatedGraph. */
  accepted: string[];
  /** Suggestions left out because they said something the candidate did not. */
  leftOut: number;
  /** Notes that are not in the CV, so the candidate can place them. */
  unplaced: string[];
  reminders: string[];
};

const CERT = /\b(certified|certification|certificate|licen[cs]ed?)\b/i;
const NOT_YET = /\b(not|no|never|without|pursuing|preparing|planning|studying|enrolled|expected|in progress)\b/i;
const label = (g: Group) => (g.role ? [g.role.title, g.role.where].filter(Boolean).join(", ") : "Experience");

/**
 * The CV with the candidate's answers merged in. `accept` lists the suggestions to use; without
 * it, those with nothing to check. Anything not accepted keeps the candidate's own words.
 */
export function mergeImprovement(profile: ProfileData, raw: ImproveInput, reply: ImproveReply = NO_REPLY, accept?: string[], now = new Date()): Improvement {
  const input = improveSchema.parse(raw);
  const { highlights, notes } = saidIn(input);
  const groups = groupExperience(profile.facts);
  const skills = addSkills(profile.skills, input.newSkills.join("\n"));
  if (skills.length > MAX_SKILLS) throw new UserError(`Keep to ${MAX_SKILLS} skills.`);

  const original = new Set(profile.facts.map((f) => f.id));
  const before = layout(profile.facts, original);
  const take = (c: BulletChange) => (accept ? accept.includes(c.key) : c.warnings.length === 0);
  const changes: BulletChange[] = [];
  const accepted: string[] = [];
  const used = new Set<string>(); // what is now in the CV, by H or N number
  let leftOut = 0;
  let facts = [...profile.facts];
  let nextId = Math.max(0, ...facts.map((f) => Number(f.id.slice(1))));
  const make = (kind: Fact["kind"], text: string): Fact => ({ id: `F${++nextId}`, kind, text });
  const cite = (all: Said[], uses: string[]) => all.filter((s) => uses.includes(s.id));

  /** Check one suggestion and note it for the candidate. Returns whether to use it. */
  const offer = (key: string, role: string, from: string, text: string, based: Said[], ended = false): boolean => {
    const support = [from, ...based.map((s) => s.text)].filter(Boolean).join("\n");
    if (sameWording(support, text)) return false;
    const warnings = ground(text, support, skills);
    if (!warnings) { leftOut++; return false; }
    // Work they still do must not read as finished, or the other way round. A job they have just left is finished.
    const was = from || based[0]?.text || "";
    warnings.push(...checkTense(was, text).map((x) => x.message.replace("Your fact", "Your line")).filter((m) => !(ended && m.includes("work you do now"))));
    const c: BulletChange = { key, role, before: from || based.map((s) => s.text).join("\n"), after: text, notes: from ? based.map((s) => s.text) : [], warnings };
    changes.push(c);
    if (!take(c)) return false;
    accepted.push(key);
    return true;
  };

  // 1. Better wording for lines already on the CV. Headings are never reworded, and results typed
  //    for the recent job are never used for another line.
  const seen = new Set<string>();
  const justLeft = leftJob(groups, input);
  for (const u of reply.updated_bullets) {
    const g = groups.find((x) => x.lines.some((f) => f.id === u.fact_id));
    const fact = g?.lines.find((f) => f.id === u.fact_id);
    if (!g || !fact || seen.has(fact.id)) continue;
    seen.add(fact.id);
    const next = facts.map((f) => (f.id === fact.id ? { ...f, text: u.text } : f));
    if (layout(next, original) !== before) { leftOut++; continue; }
    const based = cite(notes, u.uses);
    if (!offer(`u:${fact.id}`, label(g), fact.text, u.text, based, g === justLeft)) continue;
    facts = next;
    based.forEach((s) => used.add(s.id));
  }

  // 2. Lines for the recent job: the suggested wording where accepted, else the candidate's own.
  const suggestions = reply.new_bullets.map((b, i) => ({ ...b, key: `n:${i}` }));
  const addedRoles: AddedRole[] = [];
  const reminders: string[] = [];
  const insert = (at: number, items: Fact[]) => { facts = [...facts.slice(0, at), ...items, ...facts.slice(at)]; };
  const after = (g: Group) => facts.findIndex((f) => f.id === (g.lines.at(-1) ?? g.head.at(-1))!.id) + 1;

  if (input.recentRole) {
    const r = { ...input.recentRole, title: input.recentRole.title.replace(/\s*,\s*/g, " - ") };
    const existing = findRole(groups, input.recentRole);
    const name = `${r.title}, ${r.company}`;
    const wording = new Map<string, string>(); // H number → the suggestion that says it
    const extra: string[] = [];
    const claimed = new Set<string>();
    for (const b of suggestions.filter((x) => x.under === "NEW")) {
      const based = cite([...highlights, ...notes], b.uses).filter((s) => !claimed.has(s.id));
      if (based.length === 0) { leftOut++; continue; }
      based.forEach((s) => claimed.add(s.id));
      if (!offer(b.key, name, "", b.text, based)) continue;
      based.forEach((s) => used.add(s.id));
      const firstH = based.find((s) => s.id.startsWith("H"));
      if (firstH) wording.set(firstH.id, b.text);
      else extra.push(b.text);
    }
    const lines = [...highlights.flatMap((h) => (wording.has(h.id) ? [wording.get(h.id)!] : used.has(h.id) ? [] : [h.text])), ...extra];
    const bullets = lines.map((t) => make("achievement", t));

    if (existing) {
      insert(after(existing), bullets);
      addedRoles.push({ title: existing.role!.title, company: existing.role!.where, dates: existing.role!.dates, existing: true, lines });
    } else {
      const start = readMonth(r.startDate);
      if (!start) throw new UserError("Add the month and year you started, like Jan 2024.");
      const end = r.isCurrent ? null : readMonth(r.endDate);
      if (!r.isCurrent && !end) throw new UserError("Add the month and year you left, like Mar 2025, or say you still work there.");
      const today = now.getUTCFullYear() * 12 + now.getUTCMonth();
      if (start.n > today || (end && end.n > today)) throw new UserError("Those dates are in the future. Add only a job you have started.");
      // A year on its own covers all of it, so "2024 to 2024" is fine.
      if (end && end.n + (end.text.length === 4 ? 11 : 0) < start.n) throw new UserError("The end date is before the start date.");

      const prior = groups.find(isCurrent);
      const left = input.previousRoleEnd ? readMonth(input.previousRoleEnd) : null;
      if (input.previousRoleEnd && !left) throw new UserError("Write when your previous job ended like Dec 2023.");
      if (left && prior) {
        const began = roleMonths(prior.role!.dates);
        if (left.n > today || (began && left.n + (left.text.length === 4 ? 11 : 0) < began.n)) throw new UserError("Check when your previous job ended: it must be after it started and not in the future.");
        const heading = new Set(prior.head.map((f) => f.id));
        facts = facts.map((f) => (heading.has(f.id) ? { ...f, text: f.text.replace(/(-|–|—|\bto)(\s*)(present|now|current)\b/i, `$1$2${left.text}`) } : f));
      } else if (prior && r.isCurrent) {
        reminders.push(`Your CV will show two current jobs: this one and ${label(prior)}. If you left that one, go back and add when.`);
      }
      if (profile.years_experience !== null) reminders.push(`Your profile still says ${profile.years_experience} years of experience. Change it on the profile if that is out of date.`);

      const dates = `${start.text} - ${end ? end.text : "Present"}`;
      const head = make("experience", `${r.title}, ${r.company}, ${dates}`);
      const at = placeFor(facts, groups, start.n);
      const old = facts;
      const fits = (items: Fact[]) => {
        facts = old;
        insert(at, items);
        const mine = groupExperience(facts).find((g) => g.head.length === 1 && g.head[0].id === head.id);
        return layout(facts, original) === before && mine?.role?.title === r.title && mine.lines.length === bullets.length;
      };
      // A short last line can read as part of the next heading; a full stop ends it.
      const closed = bullets.map((b, i) => (i === bullets.length - 1 && !/[.;:]$/.test(b.text) ? { ...b, text: `${b.text}.` } : b));
      if (!fits([head, ...bullets]) && !fits([head, ...closed])) {
        throw new UserError("This job could not be placed in your CV. Shorten the title or employer, and leave dates out of the results.");
      }
      addedRoles.push({ title: r.title, company: r.company, dates: dates.replace(" - ", " to ").replace("Present", "now"), existing: false, lines });
    }
    if (existing && (layout(facts, original) !== before || !bullets.every((b) => isLine(facts, b)))) throw new UserError("These results could not be placed in your CV. Leave dates out of them.");
  }

  // 3. Notes: under a job already on the CV where the AI placed them, or as a certification.
  const addedCertifications: string[] = [];
  const free = (uses: string[]) => cite(notes, uses).filter((s) => !used.has(s.id));
  for (const b of suggestions.filter((x) => /^F\d/.test(x.under))) {
    const g = groups.find((x) => [...x.head, ...x.lines].some((f) => f.id === b.under));
    const based = free(b.uses);
    if (!g || based.length === 0) { leftOut++; continue; }
    const was = facts;
    const added = make("achievement", b.text);
    insert(after(g), [added]);
    const ok = layout(facts, original) === before && isLine(facts, added);
    facts = was;
    if (!ok) { leftOut++; continue; }
    if (!offer(b.key, label(g), "", b.text, based)) continue;
    insert(after(g), [added]);
    based.forEach((s) => used.add(s.id));
  }
  // Certifications go in as the candidate wrote them.
  const cited = new Set(suggestions.filter((b) => b.under === "CERT").flatMap((b) => b.uses));
  for (const n of notes) {
    if (used.has(n.id) || NOT_YET.test(n.text) || !(CERT.test(n.text) || (cited.has(n.id) && /\b[A-Z]{2,}\b/.test(n.text)))) continue;
    used.add(n.id);
    if (facts.some((f) => sameWording(f.text, n.text))) continue;
    insert(facts.length, [make("certification", n.text)]);
    addedCertifications.push(n.text);
  }

  if (facts.length > 200) throw new UserError("Your CV has too many lines to add these. Remove some from your profile first.");
  const parsed = profileDataSchema.safeParse({ ...profile, skills, facts });
  if (!parsed.success) throw new UserError("Some of this is too long for your CV. Shorten it and try again.");
  return {
    addedRoles, updatedBullets: changes, addedCertifications, addedSkills: skills.slice(profile.skills.length), updatedGraph: parsed.data,
    accepted, leftOut, unplaced: notes.filter((n) => !used.has(n.id)).map((n) => n.text), reminders,
  };
}

/** The job the candidate says they have now left, if their CV still shows it as current. */
const leftJob = (groups: Group[], input: ImproveInput) => (input.recentRole && input.previousRoleEnd && !findRole(groups, input.recentRole) ? groups.find(isCurrent) : undefined);

/** Where a job that began in month `n` goes: the CV's own order is kept, newest first or oldest first. */
function placeFor(facts: Fact[], groups: Group[], n: number): number {
  const dated = groups.flatMap((g) => { const m = g.role && roleMonths(g.role.dates); return m ? [{ g, n: m.n }] : []; });
  const index = (f: Fact) => facts.findIndex((x) => x.id === f.id);
  const oldestFirst = dated.length > 1 && dated[0].n < dated.at(-1)!.n;
  const next = dated.find((d) => (oldestFirst ? d.n > n : d.n <= n));
  if (next) return index(next.g.head[0]);
  // Projects come after every job.
  const projects = groups.find((g) => g.head[0]?.text === PROJECTS_HEADING);
  if (projects) return index(projects.head[0]);
  const last = groups.at(-1);
  // Lines with no job above them stay first, so they are not taken for this job's.
  return last ? index((last.lines.at(-1) ?? last.head.at(-1))!) + 1 : facts.length;
}

// ---------- the prompt ----------

export const IMPROVE_SYSTEM_PROMPT =
  "You help a job seeker bring their own CV up to date. Follow every rule in the user's message exactly. " +
  "Use only what they list. Never invent employers, job titles, dates, numbers, skills or qualifications.";

/** Only the experience lines and the new answers are sent, and only changed lines are asked for. */
export function buildImprovePrompt(profile: ProfileData, input: ImproveInput): string {
  const { highlights, notes } = saidIn(input);
  const skills = addSkills(profile.skills, input.newSkills.join("\n"));
  const r = input.recentRole;
  const groups = groupExperience(profile.facts);
  const left = leftJob(groups, input);
  const ended = new Set(left?.lines.map((f) => f.id));
  const tenses = [
    ...tenseRules(profile.facts.filter((f) => !ended.has(f.id))).filter((t) => !t.includes("cover_letter")),
    ...(ended.size ? [`- I HAVE NOW LEFT this job, so write its lines in the past tense: ${[...ended].join(", ")}.`] : []),
  ];
  return [
    "Suggest better wording for single lines of my CV. Follow these rules strictly:",
    "1. Use ONLY what is in the line you reword and the H and N lines you list in \"uses\". Never add an employer, job title, date, number, metric, team size, degree, certification, tool or skill that is not there, and never move something from one job to another.",
    "2. Start every line with an action verb, then what I did, then the result with my own numbers. Keep the tense of the line you reword: work I still do stays in the present, finished work stays in the past. Do not add a purpose or result I did not state. Keep every number exactly as I wrote it, in digits. No first person, at most 30 words.",
    "3. UPDATED lines: at most 12, only where a line is weak, passive (\"responsible for\", \"worked on\") or can use a N line about the same job. Never return a line that needs no change, or a line marked as a heading.",
    "4. NEW lines: turn each H line into one line under \"NEW\". A N line about a job on my CV goes under that job's heading id, if rule 3 did not use it. A N line that is a certification goes under \"CERT\". Use each H and N line once. If a N line fits nowhere, leave it out.",
    "5. Where a line already means the same thing, use the wording employers use for MY TARGET and the names in MY SKILLS. My target is not something I have done: never claim it.",
    "6. Do not say I led, managed or grew anything unless the line says so.",
    "7. Reply with ONLY one JSON object in exactly the format under OUTPUT FORMAT, with no other text.",
    ...(tenses.length ? ["", "TENSE", ...tenses] : []),
    "",
    `MY TARGET: ${input.targetRoleFocus || "not given"}`,
    `MY SKILLS: ${skills.join(", ") || "none listed"}`,
    "",
    "MY EXPERIENCE NOW",
    ...groups.flatMap((g) => [...g.head.map((f) => `${f.id} (heading): ${f.text}`), ...g.lines.map((f) => `${f.id}: ${f.text}`)]),
    ...(r ? ["", `NEW: RESULTS AS ${r.title} AT ${r.company}`, ...highlights.map((h) => `${h.id}: ${h.text}`)] : []),
    ...(notes.length ? ["", "NOTES", ...notes.map((n) => `${n.id}: ${n.text}`)] : []),
    "",
    "OUTPUT FORMAT",
    JSON.stringify({ updated_bullets: [{ fact_id: "F2", text: "the reworded line", uses: ["N1"] }], new_bullets: [{ under: "NEW", text: "the line", uses: ["H1"] }] }),
  ].join("\n");
}

// ---------- preview and apply ----------

export type ImproveDeps = HuntDeps & { updateCvData?: typeof updateCvData };
/** What the page shows, and what it sends back to apply it. */
export type ImprovePreview = Omit<Improvement, "updatedGraph"> & { baseId: string; reply: ImproveReply; reworded: boolean };

export function readInput(raw: unknown): ImproveInput {
  const p = improveSchema.safeParse(raw);
  if (p.success) return p.data;
  const i = p.error.issues[0];
  throw new UserError(i?.code === "too_big" ? "One of your answers is too long. Shorten it and try again." : i?.message ?? "Check your answers and try again.");
}

const isEmpty = (i: ImproveInput) => !i.recentRole && i.newSkills.length === 0 && !i.extraNotes;

/** Work out the changes and save nothing. With `useAi`, one call asks for better wording and counts as a quarter of a run. */
export async function previewImprovement(ctx: Ctx, raw: unknown, useAi: boolean, deps: ImproveDeps = {}): Promise<ImprovePreview> {
  const input = readInput(raw);
  const profile = await (deps.getApprovedProfile ?? getApprovedProfile)(ctx);
  if (!profile) throw new UserError("Approve your profile first.");
  if (input.recentRole && findRole(groupExperience(profile.data.facts), input.recentRole) && !input.recentRole.highlights) {
    throw new UserError("That job is already on your CV. Add at least one new result for it.");
  }
  // Mistakes in the answers are found before anything is sent or counted.
  mergeImprovement(profile.data, input);

  let reply = NO_REPLY;
  let reworded = false;
  const { highlights, notes } = saidIn(input);
  const toReword = highlights.length + notes.length + groupExperience(profile.data.facts).reduce((n, g) => n + g.lines.length, 0);
  if (useAi && toReword > 0) {
    const engine = await currentEngine(ctx, deps);
    if (!engine) throw new UserError("There is no AI to reword with. Continue with your own words, or connect a key in Settings.");
    try {
      const run = await countedRun(ctx, engine, ADAPT_RUN, deps, async (complete) => {
        const res = await complete({ systemPrompt: IMPROVE_SYSTEM_PROMPT, userPrompt: buildImprovePrompt(profile.data, input),
          // Only changed lines come back. A candidate's own model may also think, which counts towards its limit.
          ...(engine.kind === "hosted" ? { maxTokens: 4000 } : {}), noThinking: true });
        const parsed = parseReply(res.raw);
        if (!parsed) throw new HuntUpstreamError("The AI's reply could not be used. Try again, or continue with your own words.", "bad_response", engine.kind === "hosted");
        return parsed;
      });
      reply = run.value;
      reworded = true;
    } catch (e) {
      // The same limits as preparing jobs, but here the candidate can simply go on without the AI.
      if (e instanceof QuotaExceededError) throw new UserError(`You have no AI runs left for this until ${new Date(e.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" })}. You can still continue with your own words.`);
      if (e instanceof HuntUpstreamError && e.kind === "busy") throw new HuntUpstreamError("Job Hunter's AI has done all it can for today. Try again tomorrow, or continue with your own words.", "busy", true);
      throw e;
    }
  } else if (isEmpty(input)) {
    throw new UserError("Nothing to update yet. Answer at least one question.");
  }
  const { updatedGraph, ...diff } = mergeImprovement(profile.data, input, reply);
  void updatedGraph;
  return { ...diff, baseId: profile.id, reply, reworded };
}

const applySchema = z.object({ baseId: z.string().uuid(), reply: replySchema, accept: z.array(z.string().max(20)).max(80) });

/** Save the changes the candidate chose as a new approved version. The merge and its checks run again here. */
export async function applyImprovement(ctx: Ctx, rawInput: unknown, rawChoice: unknown, deps: ImproveDeps = {}): Promise<{ changed: boolean }> {
  const input = readInput(rawInput);
  const choice = applySchema.safeParse(rawChoice);
  if (!choice.success) throw new UserError("Those changes could not be read. Look at the changes again.");
  return (deps.updateCvData ?? updateCvData)(ctx, choice.data.baseId, (current) => mergeImprovement(current, input, choice.data.reply, choice.data.accept).updatedGraph);
}
