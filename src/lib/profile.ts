import { z } from "zod";

export const FACT_KINDS = ["experience", "achievement", "education", "certification", "skill", "summary"] as const;

export const factSchema = z.object({
  id: z.string().regex(/^F\d+$/),
  kind: z.enum(FACT_KINDS),
  text: z.string().trim().min(1).max(600),
});
export type Fact = z.infer<typeof factSchema>;

export const profileDataSchema = z.object({
  full_name: z.string().trim().max(200).default(""),
  email: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(50).default(""),
  headline: z.string().trim().max(300).default(""),
  location: z.string().trim().max(200).default(""),
  // null = unknown. Never guessed when the CV does not support it.
  years_experience: z.number().min(0).max(60).nullable().default(null),
  skills: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
  facts: z.array(factSchema).max(200).default([]),
});
export type ProfileData = z.infer<typeof profileDataSchema>;

export const preferencesSchema = z.object({
  // Room for ten choices from the lists (preference-lists.ts), or the same typed by hand.
  desired_roles: z.string().trim().max(600).default(""),
  locations: z.string().trim().max(600).default(""),
  work_arrangement: z.enum(["", "onsite", "hybrid", "remote", "any"]).default(""),
  salary_preference: z.string().trim().max(200).default(""),
  notice_period: z.string().trim().max(100).default(""),
});
export type Preferences = z.infer<typeof preferencesSchema>;

export function emptyProfile(): ProfileData {
  return profileDataSchema.parse({});
}

/** Renumber fact ids F1..Fn in order, so ids stay stable within one profile version. */
export function renumberFacts(facts: Omit<Fact, "id">[]): Fact[] {
  return facts.map((f, i) => ({ ...f, id: `F${i + 1}` }));
}
