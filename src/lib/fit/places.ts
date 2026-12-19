/**
 * Whether a job's location is one the candidate wants, from what both sides state.
 * Uses the list of cities and countries the profile offers (preference-lists.ts): other names count
 * (Bangalore, NYC), Delhi NCR covers Gurugram and Noida, and "Anywhere in India" covers the country.
 * A place typed by hand that is not on the list counts only where the job names it in full.
 */
import { anywhereIn, COUNTRIES, INDIA, SINGAPORE, type CityChoice } from "@/lib/preference-lists";

const ALL = [INDIA, ...COUNTRIES];

/** Lower case, no accents, single spaces, padded so whole words can be looked up. */
const flat = (s: string) => ` ${s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

type Named = { text: string; id: string; country: string; common: boolean };
const NAMED: Named[] = [
  ...ALL.flatMap((c) => c.cities.flatMap((x) => x.places.flatMap((p) => p.names.map((n) => ({ text: flat(n), id: p.id, country: c.name, common: Boolean(x.common) }))))),
  ...SINGAPORE.places.flatMap((p) => p.names.map((n) => ({ text: flat(n), id: p.id, country: "Singapore", common: false }))),
].sort((a, b) => b.text.length - a.text.length); // the longest name first, so "Navi Mumbai" is read before "Mumbai"
const RAW = ALL.flatMap((c) => c.cities.flatMap((x) => x.places.flatMap((p) => (p.raw ? [{ re: p.raw, id: p.id, country: c.name }] : []))));
const COUNTRY_NAMES = ALL.flatMap((c) => [c.name, ...c.also].map((n) => ({ text: flat(n), country: c.name })));

/** Whether these words are exactly one known place's name ("navi mumbai", "delhi ncr"), and whether a country's. */
export function placeName(s: string): "city" | "country" | null {
  const f = flat(s);
  if (f.trim() === "") return null;
  if (NAMED.some((n) => n.text === f)) return "city";
  return COUNTRY_NAMES.some((n) => n.text === f) ? "country" : null;
}

const US_STATES = "alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma oregon pennsylvania tennessee texas utah vermont virginia washington wisconsin wyoming".split(" ");
const INDIA_STATES = ["karnataka", "maharashtra", "haryana", "uttar pradesh", "tamil nadu", "telangana", "gujarat", "west bengal", "kerala", "rajasthan", "punjab", "andhra pradesh", "madhya pradesh", "bihar", "odisha", "goa", "assam", "jharkhand", "uttarakhand"];
/** Cities left off the list that still place a job in India, for "Anywhere in India". */
const MORE_INDIA = ["jaipur", "kochi", "cochin", "coimbatore", "indore", "chandigarh", "mohali", "nagpur", "lucknow", "surat", "vadodara", "thiruvananthapuram", "trivandrum", "bhubaneswar", "visakhapatnam", "mysore", "mysuru", "mangalore", "nashik", "patna", "ranchi", "bhopal"];
// ", TX" or "US-CA-": left out are codes that also stand for a country or an Indian state (IN, DE, CA alone is checked against Canada below).
const US_CODE = /(?:,\s*|\bUS-|\bRemote - )(AL|AK|AZ|AR|CA|CO|CT|FL|GA|HI|ID|IL|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b/;
const ELSEWHERE: [string, string][] = [["ontario", "Canada"], ["british columbia", "Canada"], ["quebec", "Canada"], ["alberta", "Canada"], ["costa rica", "Costa Rica"], ["philippines", "Philippines"], ["pakistan", "Pakistan"]];

const has = (t: string, phrase: string) => t.includes(` ${phrase} `);

/** The countries a piece of text names, and the listed cities in it. */
function read(segment: string) {
  let t = flat(segment);
  const countries = new Set(COUNTRY_NAMES.filter((c) => t.includes(c.text)).map((c) => c.country));
  for (const [name, c] of ELSEWHERE) if (has(t, name)) countries.add(c);
  if (INDIA_STATES.some((s) => has(t, s)) || MORE_INDIA.some((s) => has(t, s))) countries.add("India");
  const found: Named[] = [];
  for (const n of NAMED) {
    if (!t.includes(n.text)) continue;
    found.push(n);
    // Taken out once read, so "Cambridge MA" is not read again as Cambridge. A name can stand for two places (Bay Area).
    if (!NAMED.some((m) => m.text === n.text && m.id !== n.id && !found.includes(m))) t = t.replaceAll(n.text, " · ");
  }
  for (const r of RAW) if (r.re.test(segment)) found.push({ text: "", id: r.id, country: r.country, common: false });
  const usState = US_STATES.some((s) => has(t, s));
  const usCode = US_CODE.test(segment) && ![...countries, ...found.map((f) => f.country)].some((c) => c !== "United States" && !found.some((f) => f.country === c && f.common));
  if (usState || usCode) countries.add("United States");
  // London, Ontario and Birmingham, Alabama are not the cities on the list.
  const cities = found.filter((f) => !f.common || countries.size === 0 || countries.has(f.country));
  for (const f of cities) countries.add(f.country);
  return { cities, countries, rest: t };
}

const SEGMENT = /[;|•\n]|\s\/\s|\s+or\s+/i;

type Wanted = { text: string; ids: Set<string>; countries: Set<string>; phrases: string[] };

const NOT_PLACE = /\b(remote|wfh|work from home|hybrid|on ?site|on-site|in office|office|flexible|anywhere|worldwide|global)\b/gi;

/** What the candidate's locations text asks for: listed cities, whole countries, and other places as typed. */
export function wantedPlaces(text: string): Wanted {
  const out: Wanted = { text, ids: new Set(), countries: new Set(), phrases: [] };
  const alone: string[] = [];
  for (const entry of text.split(/[,;/|\n]|\bor\b|\band\b(?! silicon)/i).map((s) => s.trim()).filter(Boolean)) {
    const whole = ALL.find((c) => flat(anywhereIn(c)) === flat(entry) || flat(`Anywhere in ${c.name}`) === flat(entry));
    if (whole) { out.countries.add(whole.name); continue; }
    const listed = ([...ALL.flatMap((c) => c.cities), SINGAPORE] as CityChoice[]).find((c) => flat(c.name) === flat(entry));
    if (listed) { for (const p of listed.places) out.ids.add(p.id); continue; }
    const r = read(entry);
    if (r.cities.length) { for (const c of r.cities) out.ids.add(c.id); continue; }
    // "Remote (India)" asks for remote work, not for every city in the country.
    if (/\b(remote|wfh|work from home)\b/i.test(entry)) continue;
    const t = flat(entry);
    const c = COUNTRY_NAMES.find((n) => n.text === t);
    if (c) { alone.push(c.country); continue; }
    const name = flat(entry.replace(NOT_PLACE, " ")).trim();
    if (name.length > 2) out.phrases.push(name);
  }
  // A state or country after a city says where the city is ("Austin, Texas", "Bengaluru, India").
  const region = (p: string) => US_STATES.includes(p) || INDIA_STATES.includes(p);
  if (out.ids.size || out.phrases.some((p) => !region(p))) out.phrases = out.phrases.filter((p) => !region(p));
  if (!out.ids.size && !out.phrases.length) for (const c of alone) out.countries.add(c);
  return out;
}

export const wantsSomewhere = (w: Wanted) => w.ids.size > 0 || w.countries.size > 0 || w.phrases.length > 0;

/** Whether the job's location names a place the candidate wants. */
export function inWantedPlace(jobLocation: string, w: Wanted): boolean {
  if (w.phrases.some((p) => has(flat(jobLocation), p))) return true;
  return jobLocation.split(SEGMENT).some((segment) => {
    const r = read(segment);
    return r.cities.some((c) => w.ids.has(c.id)) || [...r.countries].some((c) => w.countries.has(c));
  });
}

// ---------- remote ----------

// Countries and regions a remote posting may be based in, beyond the listed ones.
const ABROAD = new RegExp(`\\b(${[
  "US|USA|U\\.S\\.|United States|North America|Latin America|Americas?|LATAM|LatAm|NAMER|East Coast|West Coast|DC|New York|NYC|San Francisco|Seattle|New Hampshire|New Mexico|Rhode Island|(?:North|South) (?:Carolina|Dakota)",
  "Europe|EMEA|EU|UK|United Kingdom|England|Scotland|London|Germany|France|Netherlands|Ireland|Spain|Portugal|Italy|Belgium|Luxembourg|Switzerland|Austria|Poland|Czechia|Czech Republic|Slovakia|Slovenia|Hungary|Romania|Bucharest|Bulgaria|Greece|Cyprus|Malta|Croatia|Serbia|Ukraine|Lithuania|Vilnius|Latvia|Estonia|Denmark|Sweden|Norway|Finland|Iceland|Turkey|Türkiye",
  "Canada|Mexico|Brazil|S[aã]o Paulo|Colombia|Argentina|Chile|Peru|Uruguay|Costa Rica",
  "Australia|New Zealand|Japan|Tokyo|China|Hong Kong|Taiwan|Taipei|Korea|Seoul|Singapore|Malaysia|Kuala Lumpur|Indonesia|Jakarta|Thailand|Bangkok|Vietnam|Philippines|Manila|Pakistan|Bangladesh|Sri Lanka|Nepal",
  "Israel|Egypt|Kenya|Nigeria|South Africa|Morocco|Bahrain|Kuwait|Oman|Jordan",
].join("|")})\\b`);
// Open to a region that can include India, so never taken as abroad.
const MAY_INCLUDE_INDIA = /\b(apac|asia|worldwide|global|globally|anywhere|international)\b/i;

/** The country or region a remote job is based in, when the posting names one and nothing in it allows for India. */
export function remoteAbroad(jobLocation: string): string | null {
  const countries = new Set(jobLocation.split(SEGMENT).flatMap((s) => [...read(s).countries]));
  if (countries.has("India") || /\bindia\b/i.test(jobLocation) || MAY_INCLUDE_INDIA.test(jobLocation)) return null;
  return jobLocation.match(ABROAD)?.[0] ?? [...countries][0] ?? null;
}

/** Whether the candidate asks for remote work in India and nowhere says remote work in general ("Remote", "Remote (worldwide)"). */
export function remoteInIndiaOnly(wantedText: string): boolean {
  const remote = wantedText.split(/[,;/|\n]/).filter((s) => /\bremote\b/i.test(s));
  return remote.length > 0 && remote.every((s) => /\bindia\b/i.test(s));
}
