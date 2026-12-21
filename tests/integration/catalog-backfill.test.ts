/**
 * Reading the text of postings a board lists without it (SmartRecruiters), against LOCAL Supabase
 * only. Posting pages come from synthetic fixtures through an injected fetcher; no real board is read.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Fetcher } from "@/lib/sources/boards";
import { backfillDetails } from "@/lib/services/catalog";
import { approveDraft, saveDraft, startManualDraft } from "@/lib/services/profile";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const SECRET = randomBytes(32).toString("hex");

type U = { supabase: SupabaseClient; userId: string };
const made: string[] = [];
async function makeUser(): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  made.push(data.user.id);
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}

let board = "";
let companyId = "";
const ids = { a: "", b: "", c: "" };
/** The scheduled run's view, with every other company's postings left out (the local list may hold real ones). */
const onlyOurs = { rpc: async (fn: string, args: Record<string, unknown>) => {
  const res = await anon.rpc(fn, args);
  if (fn !== "cron_catalog_missing_details") return res;
  return { ...res, data: ((res.data ?? []) as { company_id: string }[]).filter((x) => x.company_id === companyId) };
} } as unknown as SupabaseClient;
const page = (text: string) => JSON.stringify({ jobAd: { sections: {
  jobDescription: { title: "Job Description", text: `<p>Own pricing for ${text}.</p><ul><li>Run SQL analyses</li><li>Write product specs</li></ul>` },
  qualifications: { title: "Qualifications", text: "<ul><li>5 years in product management</li><li>Experience with A/B testing</li></ul>" },
} } });
/** Postings a and c have a page; b's is gone. */
const fetcher: Fetcher = async (url) => {
  const id = url.split("/").pop() ?? "";
  const ok = id === "a-1" || id === "c-1";
  return Object.defineProperty(new Response(ok ? page(id) : "{}", { status: ok ? 200 : 404 }), "url", { value: url });
};

beforeAll(async () => {
  const k = await admin.from("alert_cron_keys").insert({ key_hash: "\\x" + createHash("sha256").update(SECRET).digest("hex") });
  if (k.error) throw k.error;
  board = `sr${randomUUID().slice(0, 8)}`;
  const c = await admin.from("catalog_companies").insert({ provider: "smartrecruiters", board, company: `Synthetic ${board}` }).select("id").single();
  if (c.error) throw c.error;
  companyId = c.data.id;
  for (const [key, n] of [["a", 0], ["b", 1], ["c", 2]] as const) {
    const j = await admin.from("catalog_jobs").insert({
      company_id: companyId, external_id: `${key}-1`, title: "Product Manager", company: `Synthetic ${board}`,
      url: `https://jobs.smartrecruiters.com/${board}/${key}-1`, first_seen_at: new Date(Date.now() - n * 1000).toISOString(),
    }).select("id").single();
    if (j.error) throw j.error;
    ids[key] = j.data.id;
  }
});
afterAll(async () => {
  for (const id of made) await admin.auth.admin.deleteUser(id);
  await admin.from("catalog_companies").delete().eq("id", companyId);
});

const details = async (id: string) => (await admin.from("catalog_jobs").select("details, details_tried_at").eq("id", id).single()).data!;

describe("Catalog descriptions read from each posting", () => {
  it("is only for the scheduled run, and the health count only for admins", async () => {
    const u = await makeUser();
    expect((await anon.rpc("cron_catalog_missing_details", { p_secret: "x".repeat(64), p_limit: 5 })).error?.message).toMatch(/not allowed/);
    expect((await u.supabase.rpc("cron_catalog_missing_details", { p_secret: SECRET, p_limit: 5 })).error).toBeTruthy();
    expect((await u.supabase.rpc("admin_catalog_description_health")).error?.message).toMatch(/not allowed/);
    sql(`insert into public.app_admins (user_id) values ('${u.userId}')`);
    const health = await u.supabase.rpc("admin_catalog_description_health");
    expect(health.error).toBeNull();
    const sr = (health.data as { provider: string; jobs: number; missing: number }[]).find((r) => r.provider === "smartrecruiters");
    expect(sr!.missing).toBeGreaterThanOrEqual(3);
  });

  it("fills in the text with its line breaks, marks candidates' fit % to be worked out again, and never blanks it", async () => {
    // A candidate holding posting a, with a fit % worked out from no text.
    const u = await makeUser();
    await startManualDraft(u);
    await saveDraft(u, profileDataSchema.parse({ full_name: "Synthetic Candidate", skills: ["SQL"], facts: [{ id: "F1", kind: "experience", text: "Product manager for payments, 2018 to 2026" }] }),
      preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bangalore", work_arrangement: "any" }));
    await approveDraft(u);
    const pv = sql(`select id from public.profile_versions where user_id = '${u.userId}' and status = 'approved' limit 1`);
    const f = await admin.from("found_jobs").insert({
      user_id: u.userId, from_catalog: true, catalog_job_id: ids.a, external_id: "a-1", title: "Product Manager", company: `Synthetic ${board}`,
      url: `https://jobs.smartrecruiters.com/${board}/a-1`, fit_pct: 100, fit_profile_version: pv,
    }).select("id").single();
    expect(f.error).toBeNull();

    const out = await backfillDetails({ anon: onlyOurs, secret: SECRET, fetcher, budgetMs: 10_000 });
    expect(out).toEqual({ tried: 3, filled: 2, failed: 1 });
    const a = await details(ids.a);
    expect(a.details).toContain("Own pricing for a-1.\n• Run SQL analyses\n• Write product specs");
    expect(a.details_tried_at).not.toBeNull();
    expect((await details(ids.b)).details).toBe("");
    expect((await admin.from("found_jobs").select("fit_profile_version").eq("id", f.data!.id).single()).data!.fit_profile_version).toBeNull();

    // b could not be read: not tried again for 7 days. a and c have text now.
    expect(await backfillDetails({ anon: onlyOurs, secret: SECRET, fetcher, budgetMs: 10_000 })).toEqual({ tried: 0, filled: 0, failed: 0 });

    // The daily list read sends no text for these postings: what was read stays.
    const blank = await anon.rpc("cron_record_catalog_details", { p_secret: SECRET, p_company: companyId, p_items: [{ external_id: "a-1", details: "" }, { external_id: "c-1", details: "  " }] });
    expect(blank.data).toBe(0);
    expect((await details(ids.a)).details).toBe(a.details);
  });
});
