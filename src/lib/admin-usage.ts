/**
 * /admin's AI use: the summary admin_ai_usage returns (migration 20261231110000_ai_usage.sql), made
 * safe to show (never NaN) and put in words. Pure: no database, so it is tested on its own.
 */
import type { AiKind } from "@/lib/ai/hosted-usage";

export const WINDOWS = { today: "Today", week: "Last 7 days", month: "This month", total: "All time" } as const;
export type WindowKey = keyof typeof WINDOWS;
export const KINDS: Record<AiKind, string> = { prepare: "Prepare", adapt: "Adapt", cv_build: "CV build", cv_improve: "CV improve", cv_read: "CV read again", test: "Admin test", assistant: "Ask Job Hunter" };

export type UsageWindow = {
  key: WindowKey; counted: number; calls: number; failed: number; units: number;
  input: number; output: number; cost: number; unpriced: number; byKind: Partial<Record<AiKind, { calls: number; units: number }>>;
};
export type Price = { in: number; out: number };
export type UsageSummary = {
  windows: UsageWindow[];
  budget: { amount: number; since: string; spent: number; unpriced: number };
  prices: Record<string, Price>;
  models: string[];
  recordedSince: string | null;
};

const num = (v: unknown) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The database's summary, with every number checked and every window present. */
export function readUsageSummary(raw: unknown): UsageSummary {
  const r = obj(raw);
  const got = Array.isArray(r.windows) ? r.windows.map(obj) : [];
  const windows = (Object.keys(WINDOWS) as WindowKey[]).map((key): UsageWindow => {
    const w = got.find((x) => x.key === key) ?? {};
    const byKind: UsageWindow["byKind"] = {};
    for (const [k, v] of Object.entries(obj(w.by_kind))) if (k in KINDS) byKind[k as AiKind] = { calls: num(obj(v).calls), units: num(obj(v).units) };
    return { key, counted: num(w.counted), calls: num(w.calls), failed: num(w.failed), units: num(w.units), input: num(w.input), output: num(w.output), cost: num(w.cost), unpriced: num(w.unpriced), byKind };
  });
  const b = obj(r.budget);
  const prices: Record<string, Price> = {};
  for (const [k, v] of Object.entries(obj(r.prices))) prices[k] = { in: num(obj(v).in), out: num(obj(v).out) };
  return {
    windows,
    budget: { amount: num(b.amount), since: typeof b.since === "string" ? b.since : "", spent: num(b.spent), unpriced: num(b.unpriced) },
    prices,
    models: Array.isArray(r.models) ? r.models.filter((m): m is string => typeof m === "string") : [],
    recordedSince: typeof r.recorded_since === "string" ? r.recorded_since : null,
  };
}

/** Estimated US$ for some tokens at a price per million: the same sum the database does. */
export const costOf = (p: Price, input: number, output: number) => (input * p.in + output * p.out) / 1_000_000;

/** "$1.24", "under $0.01" or "$0.00". */
export function usd(n: number): string {
  if (n <= 0) return "$0.00";
  if (n < 0.01) return "under $0.01";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "1.2M", "13.4k" or "950" tokens. */
export function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

/** "0.25" or "3" run units. */
export const units = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

/** What is left of the prepaid budget, and the share spent (0 to 1) for the bar. */
export function budgetLeft(b: UsageSummary["budget"]): { left: number; share: number; over: boolean } {
  const left = b.amount - b.spent;
  return { left: Math.max(0, left), share: b.amount > 0 ? Math.min(1, b.spent / b.amount) : 0, over: left < 0 };
}

/** A price typed on /admin: US$ per million tokens, 0 to 1,000, up to 4 decimals. Empty means "not set". */
export function parsePrice(v: FormDataEntryValue | null): number | null | "bad" {
  const s = typeof v === "string" ? v.trim().replace(/^\$/, "") : "";
  if (s === "") return null;
  if (!/^\d{1,4}(\.\d{1,4})?$/.test(s)) return "bad";
  const n = Number(s);
  return n <= 1000 ? n : "bad";
}
