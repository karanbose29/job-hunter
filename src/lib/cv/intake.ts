import { z } from "zod";

/**
 * What a candidate enters to have a CV built: five short questions, or text pasted from LinkedIn
 * or an old CV. Shared by the form and the server, so it imports nothing that needs the server.
 */
export const MAX_ROLES = 12;
export const MAX_ACHIEVEMENTS = 3;
export const MAX_PASTE_CHARS = 20_000;
export const MIN_PASTE_CHARS = 80;

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "january 2021", "01/2021", "2021-01" → "Jan 2021"; "2021" → "2021"; "present" → "Present"; anything else null. */
export function cvDate(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/\./g, "");
  if (/^(present|current|now|till date|today|ongoing)$/.test(t)) return "Present";
  const year = (y: string) => (/^(19|20)\d{2}$/.test(y) ? y : null);
  const named = t.match(/^([a-z]{3,9})\s+(\d{4})$/);
  if (named) {
    const m = MONTH_NAMES.find((x) => named[1].startsWith(x.toLowerCase()));
    return m && year(named[2]) ? `${m} ${named[2]}` : null;
  }
  const digits = t.match(/^(\d{1,2})\/(\d{4})$/) ?? t.match(/^(\d{4})-(\d{1,2})$/)?.map((x, i, a) => (i === 1 ? a[2] : i === 2 ? a[1] : x));
  if (digits) {
    const m = MONTH_NAMES[Number(digits[1]) - 1];
    return m && year(digits[2]) ? `${m} ${digits[2]}` : null;
  }
  return year(t);
}

const line = (max: number) => z.string().trim().max(max).transform((s) => s.replace(/\s+/g, " "));
const block = (max: number) => z.string().trim().max(max);
const date = z.string().trim().max(20).refine((d) => cvDate(d) !== null, "Choose a year for each date, with the month if you know it.");

export const roleSchema = z.object({
  title: line(80).pipe(z.string().min(1, "Add a job title.")),
  company: line(80).pipe(z.string().min(1, "Add the company.")),
  location: line(60).default(""),
  start: date,
  /** "Present" for a current job. */
  end: date,
  notes: block(3000).default(""),
});

const common = { fullName: line(200).default(""), targetRole: line(200).default("") };

export const intakeSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("guided"), ...common,
    roles: z.array(roleSchema).min(1, "Add at least one job.").max(MAX_ROLES),
    /** `role` is the position in `roles` of the job it happened in. */
    achievements: z.array(z.object({ text: line(500), role: z.number().int().min(0) })).max(MAX_ACHIEVEMENTS).default([]),
    education: block(2000).default(""),
    certifications: block(2000).default(""),
    skills: block(3000).default(""),
  }),
  z.object({
    mode: z.literal("text"), ...common,
    text: z.string().trim()
      .min(MIN_PASTE_CHARS, "Paste more of your profile: your experience, with job titles and dates.")
      .max(MAX_PASTE_CHARS, `Keep the text under ${MAX_PASTE_CHARS.toLocaleString("en-IN")} characters.`),
  }),
]);
export type Intake = z.infer<typeof intakeSchema>;
export type GuidedRole = z.infer<typeof roleSchema>;
