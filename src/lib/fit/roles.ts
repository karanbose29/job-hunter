/**
 * Job titles compared by meaning where the profile's list of roles knows it: "Chief operating
 * officer" and "COO" are one role, and so are "VP" and "Vice President". Rules only, no AI.
 */
import { ROLE_GROUPS } from "@/lib/preference-lists";

// The long and short way of writing the same words, always compared as the short one.
const SAME: [RegExp, string][] = [
  [/\bchief executive officer\b/g, "ceo"], [/\bchief operat(?:ing|ions) officer\b/g, "coo"], [/\bchief financial officer\b/g, "cfo"],
  [/\bchief technology officer\b/g, "cto"], [/\bchief marketing officer\b/g, "cmo"], [/\bchief product officer\b/g, "cpo"],
  [/\bvice president\b/g, "vp"], [/\bhuman resources?\b/g, "hr"], [/\bartificial intelligence\b/g, "ai"], [/\bmachine learning\b/g, "ml"],
  [/\bprogramme\b/g, "program"], [/\bsr\b/g, "senior"], [/\bjr\b/g, "junior"], [/\bmgr\b/g, "manager"],
];
// "Office of the CEO", "Executive Assistant to the COO": the work is for that person, not that job.
const SOMEONE_ELSES = /\b(office of (?:the )?|(?:assistant|staff|advisor|secretary|reporting|ea) (?:to )?(?:the )?|to (?:the )?)(?:c[eoftmp]o)\b|\bc[eoftmp]o s? ?office\b|\bfield cto\b/g;

/** A title in plain lower-case words, with long forms shortened. */
export function plainTitle(title: string): string {
  let t = title.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").trim();
  for (const [re, to] of SAME) t = t.replace(re, to);
  return t.replace(SOMEONE_ELSES, " ").replace(/\s+/g, " ").trim();
}

const LEADING = /^(?:(?:senior|junior|lead|principal|staff|associate) )+(?=\S)/;
/** Without the seniority at the start: "senior product manager" is still a product manager role. */
export const withoutSeniority = (plain: string) => plain.replace(LEADING, "");

const NAMES = new Map<string, string[]>();
for (const r of ROLE_GROUPS.flatMap((g) => g.roles)) {
  const all = [...new Set([r.name, ...r.finds].map(plainTitle))];
  for (const n of all) if (!NAMES.has(n)) NAMES.set(n, all);
}

/** Every way a wanted role may be written in a title, the candidate's own wording first. */
export function roleNames(wanted: string): string[] {
  const own = plainTitle(wanted);
  return [...new Set([own, ...(NAMES.get(own) ?? NAMES.get(withoutSeniority(own)) ?? [])])].filter(Boolean);
}

/** The other names of a wanted role as a posting writes them ("COO"), for searching titles elsewhere. */
export function otherNames(wanted: string): string[] {
  const own = plainTitle(wanted);
  const names = ROLE_GROUPS.flatMap((g) => g.roles).map((r) => [r.name, ...r.finds]);
  const role = names.find((ns) => ns.some((n) => plainTitle(n) === own)) ?? names.find((ns) => ns.some((n) => plainTitle(n) === withoutSeniority(own)));
  return (role ?? []).filter((n) => n.toLowerCase() !== wanted.trim().toLowerCase());
}

/** Whether the words appear together and in order in the title. */
export const hasPhrase = (plain: string, phrase: string) => phrase !== "" && ` ${plain} `.includes(` ${phrase} `);
