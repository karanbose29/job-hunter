/**
 * How the choices on the profile page are written to, and read back from, the same text fields a
 * typed answer uses. Reading never changes what is stored: it only decides what shows as chosen.
 */
import { parsePay } from "@/lib/fit/match";
import { plainTitle } from "@/lib/fit/roles";
import { anywhereIn, COUNTRIES, INDIA, NOTICE_CHOICES, REMOTE_CHOICES, ROLE_GROUPS, SINGAPORE } from "@/lib/preference-lists";

export const MAX_CHOICES = 10;

const low = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

const ROLE_NAMES = new Map(ROLE_GROUPS.flatMap((g) => g.roles).flatMap((r) => [r.name, ...r.finds].map((n) => [plainTitle(n), r.name] as const)).reverse());
const PLACE_NAMES = new Map([
  ...[INDIA, ...COUNTRIES].flatMap((c) => [anywhereIn(c), ...c.cities.map((x) => x.name)]), SINGAPORE.name, ...REMOTE_CHOICES.map((r) => r.name),
].map((n) => [low(n), n] as const));
// Only true other spellings: "Gurugram" stays Gurugram, as Delhi NCR would be a wider choice.
for (const [typed, name] of [["bangalore", "Bengaluru"], ["bombay", "Mumbai"], ["madras", "Chennai"], ["calcutta", "Kolkata"], ["nyc", "New York"], ["new york city", "New York"]]) PLACE_NAMES.set(typed, name);

/** The listed role with this name or other name, if there is one. */
export const listedRole = (s: string): string | undefined => ROLE_NAMES.get(plainTitle(s));

// Words a typed title keeps as written here, as the role list does ("HR manager", "DevOps engineer").
const KEEP = new Map([
  "CEO", "COO", "CFO", "CTO", "CMO", "CPO", "CIO", "CHRO", "CISO", "CXO", "CRO", "CBO", "VP", "AVP", "SVP", "EVP", "GM", "AGM", "DGM", "MD",
  "HR", "HRBP", "L&D", "AI", "ML", "IT", "QA", "UX", "UI", "SEO", "SEM", "PR", "R&D", "IoT", "API", "SQL", "ERP", "SAP", "CRM", "ESG", "FP&A",
  "GTM", "P&L", "BI", "PMO", "NGO", "CSR", "EHS", "KAM", "B2B", "B2C", "D2C", "SaaS", "DevOps", "MLOps", "iOS", "AWS", "BFSI", "FMCG", "CA", "CS",
  "US", "UK", "EU", "APAC", "EMEA", "MENA", "LATAM", "II", "III", "IV",
].map((w) => [w.toLowerCase(), w]));

/**
 * A typed job title written the way the list writes its roles: a capital first letter, the rest in
 * small letters, short forms such as HR and CEO in capitals. "growth accelerator MANAGER" → "Growth
 * accelerator manager". Stray marks at either end and extra spaces go.
 */
export function tidyRole(s: string): string {
  const words = s.replace(/^[\s\-–—.,:;*•·"'()]+|[\s\-–—.,:;*•·"'(]+$/g, "").replace(/\s+/g, " ").split(" ").filter(Boolean);
  return words.map((w, i) => {
    const kept = KEEP.get(w.toLowerCase());
    if (kept) return kept;
    const lower = w.toLowerCase();
    return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
  }).join(" ");
}

/** The name a typed role is kept under: the listed one if there is one, else the typed one, tidied. */
export const roleName = (s: string): string => listedRole(s) ?? tidyRole(s);

/** As listedRole, also finding the titles approved on /admin (role_title_bank), by their exact words. */
export function listedRoleWith(more: readonly string[]): (s: string) => string | undefined {
  if (!more.length) return listedRole;
  const extra = new Map(more.map((n) => [low(n), n] as const));
  return (s) => listedRole(s) ?? extra.get(low(s));
}
export const listedPlace = (s: string): string | undefined => PLACE_NAMES.get(low(s));

/** The list with what was typed added: one entry each, under the listed name where there is one. */
export function addChoices(list: string[], typed: string, listed: (s: string) => string | undefined, max = MAX_CHOICES): string[] {
  const out = [...list];
  const have = new Set(out.map(low));
  for (const part of typed.split(/[,;|\n]/)) {
    const s = part.trim().replace(/\s+/g, " ");
    if (!s) continue;
    const name = listed(s) ?? s;
    if (have.has(low(name)) || out.length >= max) continue;
    have.add(low(name));
    out.push(name);
  }
  return out;
}

/** Whether the locations include a listed place outside India, where pay is usually in another currency. */
export function wantsAbroad(locations: string): boolean {
  const abroad = new Set([SINGAPORE.name, ...COUNTRIES.flatMap((c) => [anywhereIn(c), ...c.cities.map((x) => x.name)])].map(low));
  return locations.split(",").some((s) => abroad.has(low(s)));
}

// ---------- pay ----------

/** Amounts are in lakh for rupees and thousands for the rest, all a year. */
export const PAY_CHOICES: Record<string, { label: string; unit: number; amounts: number[] }> = {
  INR: { label: "Indian rupee (LPA)", unit: 1e5, amounts: [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 100, 150, 200] },
  USD: { label: "US dollar", unit: 1e3, amounts: [60, 80, 100, 120, 150, 180, 200, 250, 300] },
  AED: { label: "UAE dirham", unit: 1e3, amounts: [120, 180, 240, 300, 360, 480, 600] },
  SGD: { label: "Singapore dollar", unit: 1e3, amounts: [60, 80, 100, 120, 150, 200, 250] },
  GBP: { label: "British pound", unit: 1e3, amounts: [40, 50, 60, 80, 100, 120, 150] },
  EUR: { label: "Euro", unit: 1e3, amounts: [40, 50, 60, 80, 100, 120, 150] },
  AUD: { label: "Australian dollar", unit: 1e3, amounts: [80, 100, 120, 150, 180, 220] },
  CAD: { label: "Canadian dollar", unit: 1e3, amounts: [80, 100, 120, 150, 180, 220] },
};

/** `to` 0 is "or more"; `other` is an amount typed by hand. */
export type PayChoice = { currency: string; from: number; to: number; other: string | null };

export const payLabel = (currency: string, n: number) => currency === "INR" ? (n >= 100 ? `₹${n / 100} crore` : `₹${n} LPA`) : `${currency} ${n}K`;

export function payText(p: PayChoice): string {
  if (p.other !== null) {
    const typed = p.other.trim();
    // "135K" with US dollar chosen is written with its currency, so it can be compared.
    return typed && !parsePay(typed) && parsePay(`${p.currency} ${typed}`) ? `${p.currency} ${typed}` : typed;
  }
  if (!p.from) return "";
  const range = p.to ? `${p.from}–${p.to}` : `${p.from}`;
  if (p.currency === "INR") return `₹${range} LPA${p.to ? "" : " or more"}`;
  return `${p.currency} ${p.to ? `${p.from}K–${p.to}K` : `${p.from}K or more`} a year`;
}

export function readPay(text: string): PayChoice {
  if (!text.trim()) return { currency: "INR", from: 0, to: 0, other: null };
  const pay = parsePay(text);
  const list = pay && PAY_CHOICES[pay.currency];
  if (pay && list && pay.period === "year") {
    const [from, to] = [pay.min / list.unit, pay.max / list.unit];
    if (list.amounts.includes(from) && (to === from || list.amounts.includes(to))) return { currency: pay.currency, from, to: to === from ? 0 : to, other: null };
  }
  return { currency: list ? pay!.currency : "INR", from: 0, to: 0, other: text };
}

export const listedNotice = (s: string): string | undefined => NOTICE_CHOICES.find((n) => low(n) === low(s));
