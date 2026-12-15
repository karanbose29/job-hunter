import { titleHasRole } from "@/lib/fit/match";
import { COUNTRIES, INDIA, REMOTE_CHOICES, ROLE_GROUPS, SINGAPORE } from "@/lib/preference-lists";
import type { Preferences, ProfileData } from "@/lib/profile";

const MAX_ROLES = 3;

/** The job titles a CV gives: the line under the name, then the first experience line's title. */
function cvTitles(data: ProfileData): string[] {
  const head = data.headline.split(/[|•·@]|\bat\b/i)[0].trim();
  const first = data.facts.find((f) => f.kind === "experience")?.text.split(/[,–—|(]|\s-\s/)[0].trim() ?? "";
  return [head, first].filter((t) => t.length >= 2 && t.length <= 120);
}

/** Roles from the list that a CV's titles name, most senior title first. Never a guess outside the list. */
export function rolesFromCv(data: ProfileData): string[] {
  const found: string[] = [];
  for (const title of cvTitles(data)) {
    for (const g of ROLE_GROUPS) for (const r of g.roles) {
      if (found.length < MAX_ROLES && !found.includes(r.name) && titleHasRole(title, r.name)) found.push(r.name);
    }
  }
  return found;
}

/** The list's name for the city a CV gives ("Bangalore" is Bengaluru, "Gurgaon" is Delhi NCR), or the city as written. */
export function locationFromCv(data: ProfileData): string {
  const city = data.location.trim();
  if (!city) return "";
  if (/^remote$/i.test(city)) return REMOTE_CHOICES[0].name;
  const same = (n: string) => n.toLowerCase() === city.toLowerCase();
  const choice = [...INDIA.cities, ...COUNTRIES.flatMap((c) => c.cities), SINGAPORE]
    .find((c) => same(c.name) || c.also.some(same) || c.places.some((p) => p.names.some(same)));
  return choice?.name ?? city;
}

/** Fill in the roles and location a CV supports, only where the candidate has not chosen any. */
export function prefillFromCv(prefs: Preferences, data: ProfileData): Preferences {
  return {
    ...prefs,
    desired_roles: prefs.desired_roles.trim() || rolesFromCv(data).join(", "),
    locations: prefs.locations.trim() || locationFromCv(data),
  };
}

/** What must be chosen before a profile is approved: without these, Hunt cannot find jobs that fit. */
export function missingPreferences(prefs: Preferences): ("roles" | "locations")[] {
  return [!prefs.desired_roles.trim() && "roles" as const, !prefs.locations.trim() && "locations" as const].filter((x) => x !== false);
}
