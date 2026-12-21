import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EXP_BANDS, viewHref, type Facets, type PersonRow, type View } from "@/lib/admin-people";
import { cvBuildLine, runsUsed } from "@/lib/admin-log";
import { hostedLimits } from "./hunt";

/** One person as admin_people returns them (migration 20261231100000_admin_console.sql). */
export type Person = {
  user_id: string; email: string | null; name: string | null; provider: string | null; join_source: string | null; batch: string | null;
  created_at: string; last_sign_in_at: string | null; runs_used: number; bonus: number; cv_used: number; cv_bonus: number;
  location: string | null; years: number | null; role: string | null; approved: boolean;
  /** Marked by an admin as a test account (migration 20270104100000_test_accounts.sql). */
  is_test?: boolean;
};
export type PersonDetail = Person & {
  tracked: number; applied: number; prepared: number;
  history: { at: string; action: string; amount: number | null; detail: string | null; admin_email: string | null }[];
};

export const PROVIDER: Record<string, string> = { email: "Email", google: "Google", linkedin_oidc: "LinkedIn" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
export const when = day;

/** "Pune · 3–5 yrs", or a dash for what is not given. */
export function placeLine(p: Pick<Person, "location" | "years">): string {
  const years = p.years === null ? null : `${p.years} ${p.years === 1 ? "yr" : "yrs"}`;
  return [p.location, years].filter(Boolean).join(" · ") || "—";
}

/** The table row for a person: text only, worked out here so the browser does no sums. */
export function toRow(p: Person, view: View, openId: string | null): PersonRow {
  const runs = hostedLimits(p.bonus).runs;
  const cv = cvBuildLine(p.cv_used, p.cv_bonus);
  return {
    id: p.user_id,
    name: p.name ?? p.email ?? "No email",
    email: p.name ? p.email ?? "" : "",
    signIn: PROVIDER[p.provider ?? ""] ?? p.provider ?? "Unknown",
    batch: p.batch,
    place: placeLine(p),
    role: p.role,
    test: p.is_test === true,
    runs: `${runsUsed(p.runs_used)} / ${runs}`,
    runsExtra: p.bonus > 0,
    cv: `${cv.used} / ${cv.allowed}`,
    cvExtra: cv.bonus > 0,
    seen: p.last_sign_in_at ? day(p.last_sign_in_at) : "Never",
    href: viewHref(view, { user: p.user_id }),
    open: p.user_id === openId,
  };
}

type Db = SupabaseClient;

export async function listPeople(supabase: Db, view: View) {
  const { data, error } = await supabase.rpc("admin_list_people", { p_filter: view.filter, p_sort: view.sort, p_page: view.page, p_per: view.per });
  if (error) return { error, total: 0, rows: [] as Person[] };
  const d = data as { total: number; rows: Person[] };
  return { error: null, total: Number(d.total) || 0, rows: d.rows ?? [] };
}

export async function peopleFacets(supabase: Db): Promise<Facets> {
  const { data, error } = await supabase.rpc("admin_people_facets");
  if (error || !data) return { batches: [], sources: [], locations: [], roles: [] };
  return data as Facets;
}

export async function personDetail(supabase: Db, id: string): Promise<PersonDetail | null> {
  const { data, error } = await supabase.rpc("admin_person", { p_user: id });
  if (error) throw new Error(error.message);
  return (data as PersonDetail | null) ?? null;
}

export const expLabel = (years: number | null) => {
  if (years === null) return EXP_BANDS.none;
  return years < 3 ? EXP_BANDS["0-2"] : years < 6 ? EXP_BANDS["3-5"] : years <= 10 ? EXP_BANDS["6-10"] : EXP_BANDS["10+"];
};
