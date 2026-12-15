/**
 * Jobs for you (the shared company list), against LOCAL Supabase only. Board responses come from
 * synthetic fixtures through an injected fetcher; nothing touches a real job board.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Fetcher } from "@/lib/sources/boards";
import { deliverForMe, fillCatalogIfStale, runCatalog } from "@/lib/services/catalog";
import { approveDraft, saveDraft, startManualDraft } from "@/lib/services/profile";
import { saveFound, type FoundJob } from "@/lib/services/sources";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const SECRET = randomBytes(32).toString("hex");

type U = { supabase: SupabaseClient; userId: string };
const made: string[] = [];
/** With `id`, the candidate gets that user id. */
async function makeUser(id?: string): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ id, email, password, email_confirm: true });
  if (error) throw error;
  made.push(data.user.id);
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}
async function approved(u: U, desired_roles: string, skills: string[] = []) {
  await startManualDraft(u);
  await saveDraft(u, profileDataSchema.parse({ full_name: "Synthetic Candidate", location: "Bengaluru", skills, facts: [{ id: "F1", kind: "experience", text: "Product manager for payments, 2018 to 2026" }] }),
    preferencesSchema.parse({ desired_roles, locations: "Bangalore", work_arrangement: "any" }));
  await approveDraft(u);
}
const posting = (id: string, text: string, location = "Bengaluru", extra: { description?: string; workplaceType?: string } = {}) => ({
  id, text, hostedUrl: `https://jobs.lever.co/synthetic/${id}`, categories: { location }, workplaceType: extra.workplaceType ?? "hybrid",
  descriptionPlain: extra.description ?? `Full synthetic description for ${text}.`,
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
/** The candidate's delivered jobs from the synthetic company (the local list may hold many real ones too). */
const ours = async (u: U) => ((await u.supabase.from("found_jobs").select("*").eq("user_id", u.userId).eq("company", NAME).order("external_id")).data ?? []) as FoundJob[];
/** An id that sorts first, so the candidate leads the due list (never delivered first, then by id) however many others are due. */
const firstId = () => `00000000-${randomUUID().slice(9)}`;
type Rpc = { data: unknown; error: { code?: string; message: string } | null };
/**
 * The scheduled delivery, to the given candidates only. The local database is shared with test
 * files running at the same time, and a delivery to one of their candidates changes what that
 * file sees. The due list is the real one, with everyone else left out. `before` runs ahead of
 * each call about a candidate and may answer it instead.
 */
async function deliverTo(users: U[], before?: (fn: string, user: string) => Promise<Rpc | void>) {
  const mine = new Set(users.map((u) => u.userId));
  const tried: string[] = [];
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<Rpc> => {
    if (fn === "cron_catalog_due") {
      const res = await anon.rpc(fn, { ...args, p_limit: 200 });
      return { data: ((res.data ?? []) as { user_id: string }[]).filter((d) => mine.has(d.user_id)).slice(0, args.p_limit as number), error: res.error };
    }
    if (fn === "cron_catalog_inputs") tried.push(args.p_user as string);
    const answer = args.p_user ? await before?.(fn, args.p_user as string) : undefined;
    return answer ?? (await anon.rpc(fn, args));
  };
  const result = await runCatalog({ anon: { rpc } as unknown as SupabaseClient, secret: SECRET, readBudgetMs: 0, deliverBudgetMs: 10_000 });
  return { result, tried };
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
afterAll(async () => {
  for (const id of made) await admin.auth.admin.deleteUser(id);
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
    // The job text functions: the secret only, never a signed-in candidate.
    expect((await anon.rpc("cron_catalog_details", { p_secret: "x".repeat(64), p_ids: [] })).error?.message).toMatch(/not allowed/);
    expect((await u.supabase.rpc("cron_catalog_details", { p_secret: SECRET, p_ids: [] })).error).toBeTruthy();
    expect((await u.supabase.rpc("cron_record_catalog_details", { p_secret: SECRET, p_company: companyId, p_items: [] })).error).toBeTruthy();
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
    const mine = await ours(pm);
    // Only the wanted role in a wanted place: not the data engineer, not London.
    expect(mine.map((r) => [r.title, r.match_level, r.from_catalog, r.source_id])).toEqual([["Senior Product Manager", "meets", true, null]]);
    // Fresh for an hour with the same profile, so viewing again does no work.
    expect(await deliverForMe(pm)).toBe(0);
    // Just after the list was read, it delivers again regardless.
    const before = (await pm.supabase.from("catalog_deliveries").select("delivered_at").single()).data!.delivered_at;
    await deliverForMe(pm, { force: true });
    expect((await pm.supabase.from("catalog_deliveries").select("delivered_at").single()).data!.delivered_at).not.toBe(before);

    // Without desired roles nothing is delivered. Approval now needs roles, so this is a profile
    // approved before that rule: the draft is approved directly, as it was then.
    const none = await makeUser();
    await startManualDraft(none);
    await saveDraft(none, profileDataSchema.parse({ full_name: "Synthetic Candidate", location: "Bengaluru", facts: [{ id: "F1", kind: "experience", text: "Product manager for payments, 2018 to 2026" }] }), preferencesSchema.parse({}));
    const draftId = (await none.supabase.from("profile_versions").select("id").eq("status", "draft").single()).data!.id;
    expect((await none.supabase.rpc("approve_profile_draft", { p_id: draftId })).error).toBeNull();
    await deliverForMe(none);
    expect(await ours(none)).toEqual([]);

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
    const row = (await ours(u)).find((r) => r.external_id === "pm-7")!;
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
    const level = { method: "preferences_v3", level: "meets", criteria: [], to_check: 0 };
    const n = await anon.rpc("cron_deliver_catalog_jobs", { p_secret: SECRET, p_user: b.userId, p_profile_version: bProfile, p_items: ids.map((id) => ({ id, level: "meets", match: level })) });
    expect(n.error).toBeNull();
    expect(n.data).toBe(ids.length);
    expect((await b.supabase.from("catalog_deliveries").select("profile_version").single()).data!.profile_version).toBe(bProfile);
    // Delivering the same jobs again adds nothing.
    const again = await anon.rpc("cron_deliver_catalog_jobs", { p_secret: SECRET, p_user: b.userId, p_profile_version: bProfile, p_items: ids.map((id) => ({ id, level: "meets", match: level })) });
    expect(again.data).toBe(0);
  });

  it("keeps each posting's text and picks related titles by skills, and remote roles abroad", async () => {
    await onlyOursDue();
    const skills = "We want SQL, A/B testing and stakeholder management. " + "Synthetic detail. ".repeat(30);
    await read(serve(board, [
      posting("po-1", "Product Operations Manager", "Bengaluru", { description: skills }),
      posting("po-2", "Manager, Product Platform", "Bengaluru", { description: "SQL helps. " + "Synthetic detail. ".repeat(30) }),
      posting("pm-us", "Product Manager", "Remote - US", { workplaceType: "remote" }),
    ]));
    const text = (await admin.from("catalog_jobs").select("details").eq("company_id", companyId).eq("external_id", "po-1").single()).data!;
    expect(text.details).toContain("stakeholder management");
    const u = await makeUser();
    await approved(u, "Product Manager", ["SQL", "A/B testing", "Stakeholder management"]);
    await deliverForMe(u);
    const mine = (await ours(u)).filter((r) => ["po-1", "po-2", "pm-us"].includes(r.external_id));
    // po-2 is related but names one skill; pm-us is remote in the US, shown with eligibility to check.
    expect(mine.map((r) => r.external_id)).toEqual(["pm-us", "po-1"]);
    const po = mine.find((r) => r.external_id === "po-1")!;
    expect(po.match!.skills).toEqual(["SQL", "A/B testing", "Stakeholder management"]);
    expect(po.match_level).toBe("partly");
    // The list (newest first) keeps the picking order: the full match before the related title.
    const shown = ((await u.supabase.from("found_jobs").select("external_id").eq("company", NAME)
      .order("first_seen_at", { ascending: false }).order("id", { ascending: false })).data ?? []).map((r) => r.external_id);
    expect(shown).toEqual(["pm-us", "po-1"]);
    // The scheduled run picks the same way, reading the text with the secret.
    const v = await makeUser(firstId());
    await approved(v, "Product Manager", ["SQL", "A/B testing", "Stakeholder management"]);
    expect((await deliverTo([v])).result).toMatchObject({ candidates: 1, candidates_skipped: 0, candidates_failed: 0 });
    const viaCron = (await ours(v)).filter((r) => ["po-1", "po-2", "pm-us"].includes(r.external_id));
    expect(viaCron.map((r) => r.external_id).sort()).toEqual(["pm-us", "po-1"]);
  });

  it("goes on to the next candidate when one fails or is gone, and tries each once a run", async () => {
    await onlyOursDue();
    await read(serve(board, [posting("pm-next", "Product Manager")]));
    const users = await Promise.all([1, 2, 3, 4].map(() => makeUser(firstId())));
    const [gone, unreadable, refused, next] = users.sort((a, b) => a.userId.localeCompare(b.userId));
    for (const u of [gone, refused, next]) await approved(u, "Product Manager");
    // A stored profile the app cannot read.
    const bad = await admin.from("profile_versions").insert({ user_id: unreadable.userId, version: 1, status: "approved", approved_at: new Date().toISOString(), data: { full_name: "Synthetic Private Name", skills: "not a list" }, preferences: {} });
    expect(bad.error).toBeNull();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { result, tried } = await deliverTo(users, async (fn, user) => {
        if (fn !== "cron_deliver_catalog_jobs") return;
        // Deleted after their profile was read: the database answers "profile not found".
        if (user === gone.userId) expect((await admin.auth.admin.deleteUser(user)).error).toBeNull();
        if (user === refused.userId) return { data: null, error: { code: "23514", message: "row contains Synthetic Private Name" } };
      });
      expect(result).toMatchObject({ candidates: 4, candidates_skipped: 1, candidates_failed: 2 });
      expect(result.delivered).toBeGreaterThanOrEqual(1);
      // The failing ones stay due, but are not tried again until the next run.
      expect(tried).toEqual([gone, unreadable, refused, next].map((u) => u.userId));
      expect((await ours(next)).map((r) => r.external_id)).toEqual(["pm-next"]);
      expect(log.mock.calls).toEqual([["[catalog delivery failed]", "ZodError"], ["[catalog delivery failed]", "deliver: 23514"]]);
    } finally {
      log.mockRestore();
    }
  });

  it("reads the list when a candidate opens Jobs after a missed daily run", async () => {
    const u = await makeUser();
    // Every company read recently: nothing to do.
    await admin.from("catalog_companies").update({ last_checked_at: new Date().toISOString(), check_open: false }).neq("id", randomUUID());
    expect(await fillCatalogIfStale(u, anon, SECRET, 5_000, serve(board, []))).toBe(false);
    expect(await fillCatalogIfStale(u, anon, undefined)).toBe(false);
    // Nothing read for two days: it reads now (here only our synthetic board answers).
    const old = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await admin.from("catalog_companies").update({ last_checked_at: old, check_open: false }).neq("id", randomUUID());
    expect(await fillCatalogIfStale(u, anon, SECRET, 5_000, serve(board, [posting("pm-9", "Product Manager")]))).toBe(true);
    expect((await admin.from("catalog_jobs").select("id").eq("company_id", companyId).eq("external_id", "pm-9")).data).toHaveLength(1);
    // One company never read (a first read that ran out of time): the next visit reads it.
    await admin.from("catalog_companies").update({ last_checked_at: new Date().toISOString(), check_open: false }).neq("id", companyId);
    await admin.from("catalog_companies").update({ last_checked_at: null }).eq("id", companyId);
    expect(await fillCatalogIfStale(u, anon, SECRET, 5_000, serve(board, [posting("pm-10", "Product Manager")]))).toBe(true);
    expect((await admin.from("catalog_jobs").select("id").eq("company_id", companyId).eq("external_id", "pm-10")).data).toHaveLength(1);
  });
});
