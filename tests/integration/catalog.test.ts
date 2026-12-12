/**
 * Jobs for you (the shared company list), against LOCAL Supabase only. Board responses come from
 * synthetic fixtures through an injected fetcher; nothing touches a real job board.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Fetcher } from "@/lib/sources/boards";
import { deliverForMe, runCatalog } from "@/lib/services/catalog";
import { approveDraft, saveDraft, startManualDraft } from "@/lib/services/profile";
import { listFound, saveFound } from "@/lib/services/sources";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const SECRET = randomBytes(32).toString("hex");

type U = { supabase: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}
async function approved(u: U, desired_roles: string) {
  await startManualDraft(u);
  await saveDraft(u, profileDataSchema.parse({ full_name: "Synthetic Candidate", location: "Bengaluru", facts: [{ id: "F1", kind: "experience", text: "Product manager for payments, 2018 to 2026" }] }),
    preferencesSchema.parse({ desired_roles, locations: "Bangalore", work_arrangement: "any" }));
  await approveDraft(u);
}
const posting = (id: string, text: string, location = "Bengaluru") => ({
  id, text, hostedUrl: `https://jobs.lever.co/synthetic/${id}`, categories: { location }, workplaceType: "hybrid",
  descriptionPlain: `Full synthetic description for ${text}.`,
});
/** Serves the one synthetic board; any other board answers 404. */
const serve = (board: string, list: unknown[]): Fetcher => async (url) =>
  Object.defineProperty(new Response(url.includes(`/${board}`) ? JSON.stringify(list) : "{}", { status: url.includes(`/${board}`) ? 200 : 404 }), "url", { value: url });

let board = "";
let companyId = "";
let NAME = "";
/** Make only the synthetic company due, so the seeded real list is not read (or touched) here. */
async function onlyOursDue() {
  await admin.from("catalog_companies").update({ last_checked_at: new Date().toISOString(), check_open: false }).neq("id", companyId);
  await admin.from("catalog_companies").update({ last_checked_at: null, check_open: false }).eq("id", companyId);
}
const read = (fetcher: Fetcher, secret = SECRET) => runCatalog({ anon, secret, fetcher, readBudgetMs: 10_000, deliverBudgetMs: 0 });

beforeAll(async () => {
  const k = await admin.from("alert_cron_keys").insert({ key_hash: "\\x" + createHash("sha256").update(SECRET).digest("hex") });
  if (k.error) throw k.error;
  board = `cat${randomUUID().slice(0, 8)}`;
  // Unique per run: the local database keeps earlier runs' synthetic companies.
  NAME = `Synthetic ${board}`;
  const c = await admin.from("catalog_companies").insert({ provider: "lever", board, company: NAME }).select("id").single();
  if (c.error) throw c.error;
  companyId = c.data.id;
});

describe("Jobs for you", () => {
  it("is read only by the scheduled run, with the registered secret", async () => {
    await onlyOursDue();
    await expect(read(serve(board, []), "x".repeat(64))).rejects.toThrow(/not allowed/);
    const u = await makeUser();
    expect((await u.supabase.rpc("cron_claim_catalog", { p_secret: SECRET })).error).toBeTruthy();
    expect((await u.supabase.rpc("cron_catalog_due", { p_secret: SECRET })).error).toBeTruthy();
    expect((await anon.rpc("catalog_inputs")).error).toBeTruthy();
    expect((await anon.rpc("deliver_catalog_jobs", { p_profile_version: randomUUID(), p_items: [] })).error).toBeTruthy();
    // Candidates can read the public list but not change it.
    expect((await u.supabase.from("catalog_companies").select("id").eq("id", companyId)).data).toHaveLength(1);
    await u.supabase.from("catalog_companies").update({ active: false }).eq("id", companyId);
    expect((await admin.from("catalog_companies").select("active").eq("id", companyId).single()).data!.active).toBe(true);
  });

  it("reads the list, delivers matching roles to each candidate, and follows postings that go and come back", async () => {
    await onlyOursDue();
    const first = await read(serve(board, [posting("pm-1", "Senior Product Manager"), posting("de-1", "Data Engineer"), posting("pm-2", "Product Manager", "London")]));
    expect(first).toMatchObject({ companies: 1, companies_failed: 0, jobs_added: 3 });
    const company = (await admin.from("catalog_companies").select("*").eq("id", companyId).single()).data!;
    expect(company).toMatchObject({ last_status: "ok", last_found: 3, check_open: false });

    const pm = await makeUser();
    await approved(pm, "Product Manager");
    expect(await deliverForMe(pm)).toBeGreaterThanOrEqual(1);
    const ours = (await listFound(pm, { source: "catalog" })).rows.filter((r) => r.company === NAME);
    // Only the wanted role in a wanted place: not the data engineer, not London.
    expect(ours.map((r) => [r.title, r.match_level, r.from_catalog, r.source_id])).toEqual([["Senior Product Manager", "meets", true, null]]);
    // Fresh for an hour with the same profile, so viewing again does no work.
    expect(await deliverForMe(pm)).toBe(0);

    // Without desired roles nothing is delivered.
    const none = await makeUser();
    await approved(none, "");
    await deliverForMe(none);
    expect((await listFound(none, { source: "catalog" })).rows.filter((r) => r.company === NAME)).toEqual([]);

    // The posting leaves the board: the catalog job and the candidate's copy are marked gone.
    await onlyOursDue();
    await read(serve(board, [posting("de-1", "Data Engineer"), posting("pm-2", "Product Manager", "London")]));
    const gone = (await pm.supabase.from("found_jobs").select("gone_at").eq("user_id", pm.userId).eq("external_id", "pm-1").single()).data!;
    expect(gone.gone_at).not.toBeNull();
    // It comes back.
    await onlyOursDue();
    await read(serve(board, [posting("pm-1", "Senior Product Manager")]));
    const back = (await pm.supabase.from("found_jobs").select("gone_at").eq("user_id", pm.userId).eq("external_id", "pm-1").single()).data!;
    expect(back.gone_at).toBeNull();
  });

  it("saves a delivered job with its full description from the company's board", async () => {
    await onlyOursDue();
    await read(serve(board, [posting("pm-7", "Product Manager, Payments")]));
    const u = await makeUser();
    await approved(u, "Product Manager");
    await deliverForMe(u);
    const row = (await listFound(u, { source: "catalog" })).rows.find((r) => r.external_id === "pm-7" && r.company === NAME)!;
    expect(row).toBeTruthy();
    const saved = await saveFound(u, row.id, serve(board, [posting("pm-7", "Product Manager, Payments")]));
    expect(saved).toMatchObject({ created: true, full: true });
    expect(saved.job.description).toContain("Full synthetic description for Product Manager, Payments.");
  });

  it("delivers only to the candidate whose profile it is, and the scheduled run can deliver too", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await approved(a, "Product Manager");
    await approved(b, "Product Manager");
    const bProfile = (await admin.from("profile_versions").select("id").eq("user_id", b.userId).eq("status", "approved").single()).data!.id;
    // a cannot deliver against b's profile.
    expect((await a.supabase.rpc("deliver_catalog_jobs", { p_profile_version: bProfile, p_items: [] })).error?.message).toMatch(/profile not found/);
    // The scheduled run delivers to b, acting as b for that call.
    const inputs = await anon.rpc("cron_catalog_inputs", { p_secret: SECRET, p_user: b.userId });
    expect(inputs.error).toBeNull();
    const ours = new Set(((await admin.from("catalog_jobs").select("id").eq("company_id", companyId)).data ?? []).map((r) => r.id));
    const ids = (inputs.data as { postings: { id: string; title: string }[] }).postings.filter((p) => ours.has(p.id) && p.title === "Product Manager, Payments").map((p) => p.id);
    expect(ids.length).toBeGreaterThan(0);
    const level = { method: "preferences_v1", level: "meets", criteria: [], to_check: 0 };
    const n = await anon.rpc("cron_deliver_catalog_jobs", { p_secret: SECRET, p_user: b.userId, p_profile_version: bProfile, p_items: ids.map((id) => ({ id, level: "meets", match: level })) });
    expect(n.error).toBeNull();
    expect(n.data).toBe(ids.length);
    expect((await b.supabase.from("catalog_deliveries").select("profile_version").single()).data!.profile_version).toBe(bProfile);
    // Delivering the same jobs again adds nothing.
    const again = await anon.rpc("cron_deliver_catalog_jobs", { p_secret: SECRET, p_user: b.userId, p_profile_version: bProfile, p_items: ids.map((id) => ({ id, level: "meets", match: level })) });
    expect(again.data).toBe(0);
  });
});
