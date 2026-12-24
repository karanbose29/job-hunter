/**
 * The quick filters on Jobs: location, work mode, how new, and company. They live in the URL
 * (`city`, `mode`, `days`, `company`), so a filtered list can be paged, shared and reloaded, and each
 * becomes a plain condition in the database query: nothing is filtered after the page is read.
 */

export type WorkMode = "remote" | "hybrid" | "onsite";
export const WORK_MODES: { key: WorkMode; label: string }[] = [
  { key: "onsite", label: "On site" }, { key: "hybrid", label: "Hybrid" }, { key: "remote", label: "Remote" },
];
export const NEW_WITHIN: { key: 1 | 7; label: string }[] = [
  { key: 1, label: "Last 24 hours" }, { key: 7, label: "Last 7 days" },
];

/** Places most candidates look, with the other spellings postings use. "Remote" also matches the work mode. */
const PLACES: { name: string; spellings: string[] }[] = [
  { name: "Remote", spellings: ["remote"] },
  { name: "Bengaluru", spellings: ["bengaluru", "bangalore"] },
  { name: "Hyderabad", spellings: ["hyderabad"] },
  { name: "Mumbai", spellings: ["mumbai", "bombay"] },
  { name: "Delhi NCR", spellings: ["delhi", "gurgaon", "gurugram", "noida"] },
  { name: "Pune", spellings: ["pune"] },
  { name: "Chennai", spellings: ["chennai"] },
];

const MAX_CITIES = 8;
const clean = (s: string) => s.replace(/[^\p{L}\p{N} .&'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 30);
const place = (city: string) => PLACES.find((p) => p.name.toLowerCase() === city.toLowerCase() || p.spellings.includes(city.toLowerCase()));

/** The choices to offer: the candidate's own cities first, then the usual places, without repeats. */
export function locationOptions(profileCities: string[]): string[] {
  const out: string[] = [];
  for (const c of [...profileCities.map(clean), ...PLACES.map((p) => p.name)]) {
    const name = place(c)?.name ?? c;
    if (name && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out.slice(0, 10);
}

/**
 * The places ticked when Jobs is opened with no location chosen: the ones on the candidate's profile.
 * None when they would also take a whole country, since the filter works by city.
 */
export function profilePlaces(locations: string): string[] {
  const all = locations.split(/[,;/|\n]/).map((s) => s.trim()).filter(Boolean);
  const names = all.map((l) => (/^remote\b/i.test(l) ? "Remote" : /^(india|anywhere\b.*)$/i.test(l) ? null : place(clean(l))?.name ?? clean(l)));
  return names.includes(null) ? [] : [...new Set(names.filter((n): n is string => Boolean(n)))].slice(0, MAX_CITIES);
}

/** One PostgREST `or` list matching any chosen city, or null when none is chosen. */
export function cityCondition(cities: string[]): string | null {
  const parts = new Set<string>();
  for (const c of cities) {
    const p = place(c);
    for (const s of p?.spellings ?? [c.toLowerCase()]) parts.add(`location.ilike.${JSON.stringify(`%${s}%`)}`);
    if (p?.name === "Remote") parts.add("workplace.eq.remote");
  }
  return parts.size ? [...parts].join(",") : null;
}

export type QuickFilters = { city: string[]; mode?: WorkMode; days?: 1 | 7; company?: string };

/** Reads the quick filters from the URL, dropping anything unexpected. */
export function readQuickFilters(sp: Record<string, string | string[] | undefined>): QuickFilters {
  const all = (k: string) => (Array.isArray(sp[k]) ? (sp[k] as string[]) : typeof sp[k] === "string" ? [sp[k] as string] : []);
  const one = (k: string) => all(k)[0];
  const city = [...new Set(all("city").map(clean).filter(Boolean))].slice(0, MAX_CITIES);
  const mode = WORK_MODES.find((m) => m.key === one("mode"))?.key;
  const days = NEW_WITHIN.find((d) => String(d.key) === one("days"))?.key;
  const company = (one("company") ?? "").trim().slice(0, 200) || undefined;
  return { city, mode, days, company };
}

/** `%`, `_` and `\` in a company name match themselves, so the comparison is exact apart from case. */
export const exactLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
