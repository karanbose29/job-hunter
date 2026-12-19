/**
 * B2 job discovery against LOCAL Supabase only. Board responses come from synthetic fixtures
 * through an injected fetcher; nothing here touches a real job board.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { deleteAccount, exportAll } from "@/lib/services/account";
import { deleteJob } from "@/lib/services/applications";
import { addSource, checkSource, dismissFound, listFound, listSources, refreshMatches, removeSource, saveFound } from "@/lib/services/sources";
import { approveDraft, saveDraft, startManualDraft } from "@/lib/services/profile";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { UserError } from "@/lib/services/types";
import type { Fetcher } from "@/lib/sources/boards";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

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

const fixture = (name: string) => readFileSync(`fixtures/boards/${name}.json`, "utf8");
const serve = (body: string | (() => string), status = 200): Fetcher => async (url) =>
  Object.defineProperty(new Response(typeof body === "function" ? body() : body, { status }), "url", { value: url });
const leverPostings = (n: number, prefix = "p") =>
  JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}`, text: `Role ${prefix} ${i}`, hostedUrl: `https://jobs.lever.co/x/${prefix}-${i}`, categories: { location: i % 2 ? "Bengaluru" : "Pune" }, descriptionPlain: `Full description ${i}. `.repeat(80) })));
/** Let a board be checked again now (tests cannot wait 10 minutes). */
const rewind = (sourceId: string) => admin.from("job_sources").update({ last_checked_at: new Date(Date.now() - 11 * 60_000).toISOString() }).eq("id", sourceId);

let A: U;
let B: U;
beforeAll(async () => {
  A = await makeUser();
  B = await makeUser();
});

describe("B2 sources", () => {
  it("adds a board from a careers link once, and refuses other sites", async () => {
    const s = await addSource(A, { board: "https://jobs.lever.co/ExampleStartup", company: "" });
    expect(s).toMatchObject({ provider: "lever", board: "ExampleStartup", company: "ExampleStartup", last_status: null });
    const again = await addSource(A, { board: "lever:examplestartup", company: "Other name" });
    expect(again.id).toBe(s.id);
    await expect(addSource(A, { board: "https://www.linkedin.com/jobs/view/1" })).rejects.toBeInstanceOf(UserError);
    await expect(addSource(A, { board: "https://www.naukri.com/x" })).rejects.toBeInstanceOf(UserError);
    await removeSource(A, s.id);
  });

  it("allows at most 20 boards", async () => {
    const U2 = await makeUser();
    for (let i = 0; i < 20; i++) await addSource(U2, { board: `ashby:board-${i}` });
    await expect(addSource(U2, { board: "ashby:board-20" })).rejects.toThrow(/up to 20/);
    expect(await listSources(U2)).toHaveLength(20);
  });

  it("records a check, refuses a second check within 10 minutes, and refuses writes without a claim", async () => {
    const s = await addSource(A, { board: "https://jobs.ashbyhq.com/exampleai", company: "Example AI" });
    const r = await checkSource(A, s.id, serve(fixture("ashby")));
    expect(r).toEqual({ added: 2, gone: 0, listed: 2 });
    await expect(checkSource(A, s.id, serve(fixture("ashby")))).rejects.toThrow(/last 10 minutes/);
    const forged = await A.supabase.rpc("record_source_fetch", { p_source: s.id, p_postings: [] });
    expect(forged.error?.message).toMatch(/no check in progress/);
    const insert = await A.supabase.from("found_jobs").insert({ user_id: A.userId, source_id: s.id, external_id: "x", title: "x", company: "x", url: "https://x.example" });
    expect(insert.error).toBeTruthy();
    const update = await A.supabase.from("found_jobs").update({ title: "changed" }).eq("source_id", s.id).select();
    expect(update.data ?? []).toEqual([]);
    const src = (await listSources(A)).find((x) => x.id === s.id)!;
    expect(src).toMatchObject({ last_status: "ok", last_found: 2, check_open: false });
  });

  it("marks postings gone when they leave the board, and back when they return", async () => {
    const s = await addSource(A, { board: "lever:gone-test", company: "Gone Co" });
    await checkSource(A, s.id, serve(leverPostings(3)));
    await rewind(s.id);
    const r2 = await checkSource(A, s.id, serve(JSON.stringify(JSON.parse(leverPostings(3)).slice(0, 2))));
    expect(r2).toEqual({ added: 0, gone: 1, listed: 2 });
    const gone = await listFound(A, { source: s.id, show: "gone" });
    expect(gone.rows.map((f) => f.external_id)).toEqual(["p-2"]);
    await rewind(s.id);
    await checkSource(A, s.id, serve(leverPostings(3)));
    expect((await listFound(A, { source: s.id, show: "gone" })).rows).toEqual([]);
    expect((await listFound(A, { source: s.id })).rows).toHaveLength(3);
  });

  it("records a failed check with its reason and frees the claim", async () => {
    const s = await addSource(A, { board: "greenhouse:missing-board", company: "Missing" });
    await expect(checkSource(A, s.id, serve("{}", 404))).rejects.toThrow(/No public board/);
    const src = (await listSources(A)).find((x) => x.id === s.id)!;
    expect(src).toMatchObject({ last_status: "not_found", check_open: false });
    expect(src.last_error).toMatch(/No public board/);
  });

  it("pages, searches and hides found jobs", async () => {
    const s = await addSource(A, { board: "lever:paging-test", company: "Paging Co" });
    await checkSource(A, s.id, serve(leverPostings(120, "pg")));
    const seen = new Set<string>();
    let page = await listFound(A, { source: s.id });
    expect(page.rows).toHaveLength(50);
    // Only a short summary is kept per posting, so a page of the list never carries full descriptions.
    expect(page.rows.every((r) => r.summary.length <= 600 && !("description" in r) && !("details" in r))).toBe(true);
    for (;;) {
      page.rows.forEach((r) => seen.add(r.id));
      if (!page.older) break;
      page = await listFound(A, { source: s.id }, page.older, "older");
    }
    expect(seen.size).toBe(120);
    const back = await listFound(A, { source: s.id }, page.newer!, "newer");
    expect(back.rows).toHaveLength(50);
    const pune = await listFound(A, { source: s.id, q: "Pune" });
    expect(pune.rows.every((r) => r.location === "Pune")).toBe(true);
    const odd = await listFound(A, { source: s.id, q: "pg 7" });
    expect(odd.rows.map((r) => r.title).sort()).toEqual(["Role pg 7", "Role pg 70", "Role pg 71", "Role pg 72", "Role pg 73", "Role pg 74", "Role pg 75", "Role pg 76", "Role pg 77", "Role pg 78", "Role pg 79"].sort());
    const weird = await listFound(A, { source: s.id, q: "a),title.eq.x,(b" });
    expect(weird.rows).toEqual([]);
    const first = pune.rows[0];
    await dismissFound(A, first.id, true);
    expect((await listFound(A, { source: s.id, q: "Pune" })).rows.find((r) => r.id === first.id)).toBeUndefined();
    expect((await listFound(A, { source: s.id, show: "dismissed" })).rows.map((r) => r.id)).toEqual([first.id]);
    await dismissFound(A, first.id, false);
    expect((await listFound(A, { source: s.id, show: "dismissed" })).rows).toEqual([]);
  });

  it("filters found jobs by city, work mode, how new and company, together with search and paging", async () => {
    const s = await addSource(A, { board: "lever:quick-filters", company: "Quick Co" });
    await checkSource(A, s.id, serve(leverPostings(110, "qf")));
    const ids = (await admin.from("found_jobs").select("id, external_id").eq("source_id", s.id)).data!;
    const byExt = (n: number) => ids.find((r) => r.external_id === `qf-${n}`)!.id;
    // qf-1 is remote in Bengaluru, qf-2 hybrid in Gurugram at another company, qf-3 found a week ago.
    await admin.from("found_jobs").update({ workplace: "remote" }).eq("id", byExt(1));
    await admin.from("found_jobs").update({ workplace: "hybrid", location: "Gurugram", company: "Other_Co%" }).eq("id", byExt(2));
    await admin.from("found_jobs").update({ first_seen_at: new Date(Date.now() - 8 * 86_400_000).toISOString() }).eq("id", byExt(3));
    // Every page, following the cursor with the same filter.
    const all = async (f: Parameters<typeof listFound>[1]) => {
      const rows = [];
      for (let page = await listFound(A, { source: s.id, ...f }); ; page = await listFound(A, { source: s.id, ...f }, page.older!, "older")) {
        rows.push(...page.rows);
        if (!page.older) return rows;
      }
    };
    const ext = async (f: Parameters<typeof listFound>[1]) => (await all(f)).map((r) => r.external_id).sort();

    expect(await ext({ mode: "remote" })).toEqual(["qf-1"]);
    expect(await ext({ city: ["Remote"], q: "qf 1" })).toEqual(["qf-1"]);
    expect(await ext({ city: ["Delhi NCR"] })).toEqual(["qf-2"]);
    expect(await ext({ city: ["Delhi NCR", "Remote"] })).toEqual(["qf-1", "qf-2"]);
    expect(await ext({ company: "Other_Co%" })).toEqual(["qf-2"]);
    expect(await ext({ company: "Other" })).toEqual([]);
    expect((await ext({ days: 7 })).includes("qf-3")).toBe(false);
    expect((await ext({ days: 7 })).length).toBe(109);
    // Bengaluru is every odd posting: 55, over a page boundary, with the city kept on each page.
    expect((await listFound(A, { source: s.id, city: ["Bangalore"] })).rows).toHaveLength(50);
    const blr = await all({ city: ["Bangalore"] });
    expect(blr).toHaveLength(55);
    expect(blr.every((r) => r.location === "Bengaluru")).toBe(true);
    const pune = await all({ city: ["Pune"], days: 7 }); // the even ones but qf-2, now in Gurugram
    expect(pune).toHaveLength(54);
    expect(pune.every((r) => r.location === "Pune")).toBe(true);
    await removeSource(A, s.id);
  });

  it("saves a posting as a Saved card with the full description, once", async () => {
    const s = await addSource(A, { board: "lever:save-test", company: "Save Co" });
    const board = leverPostings(2, "sv");
    await checkSource(A, s.id, serve(board));
    const target = (await listFound(A, { source: s.id })).rows.find((r) => r.external_id === "sv-1")!;
    expect(target.summary.length).toBeLessThanOrEqual(600);
    const saved = await saveFound(A, target.id, serve(board));
    expect(saved).toMatchObject({ created: true, full: true });
    expect(saved.job).toMatchObject({ title: "Role sv 1", company: "Save Co", source_url: "https://jobs.lever.co/x/sv-1" });
    expect(saved.job.description.length).toBeGreaterThan(1000);
    expect(saved.application).toMatchObject({ stage: "saved", employer_url: "https://jobs.lever.co/x/sv-1" });
    const again = await saveFound(A, target.id, serve(board));
    expect(again).toMatchObject({ created: false });
    expect(again.job.id).toBe(saved.job.id);
    expect((await listFound(A, { source: s.id, show: "saved" })).rows.map((r) => r.id)).toEqual([target.id]);

    // If the board cannot be read when saving, the summary and a link are used instead.
    const other = (await listFound(A, { source: s.id })).rows[0];
    const fallback = await saveFound(A, other.id, serve("{}", 500));
    expect(fallback).toMatchObject({ created: true, full: false });
    expect(fallback.job.description).toContain(`Full description: ${other.url}`);

    // Deleting the job from the tracker leaves the posting, unlinked, so it can be saved again.
    await deleteJob(A, saved.job.id);
    const relinked = (await listFound(A, { source: s.id })).rows.find((r) => r.id === target.id);
    expect(relinked?.saved_job_id).toBeNull();
  });

  it("keeps each candidate's boards and postings private", async () => {
    const s = await addSource(A, { board: "lever:private-test", company: "Private Co" });
    await checkSource(A, s.id, serve(leverPostings(2, "pv")));
    const found = (await listFound(A, { source: s.id })).rows[0];
    expect((await B.supabase.from("job_sources").select("*").eq("id", s.id)).data).toEqual([]);
    expect((await B.supabase.from("found_jobs").select("*").eq("id", found.id)).data).toEqual([]);
    expect((await listFound(B, { source: s.id })).rows).toEqual([]);
    await expect(checkSource(B, s.id, serve("[]"))).rejects.toThrow(/no longer exists/);
    await expect(saveFound(B, found.id, serve("[]"))).rejects.toThrow(/no longer exists/);
    await expect(dismissFound(B, found.id, true)).rejects.toThrow(/no longer exists/);
    const link = await B.supabase.rpc("link_found_job", { p_found: found.id, p_job: randomUUID() });
    expect(link.error).toBeTruthy();
    const del = await B.supabase.from("job_sources").delete().eq("id", s.id).select();
    expect(del.data).toEqual([]);
    const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    expect((await anon.from("found_jobs").select("*")).error).toBeTruthy();
    expect((await anon.rpc("add_job_source", { p_provider: "lever", p_board: "x", p_company: "x" })).error).toBeTruthy();
  });

  it("removing a board removes its postings but keeps saved jobs", async () => {
    const s = await addSource(A, { board: "lever:remove-test", company: "Remove Co" });
    await checkSource(A, s.id, serve(leverPostings(2, "rm")));
    const f = (await listFound(A, { source: s.id })).rows[0];
    const saved = await saveFound(A, f.id, serve(leverPostings(2, "rm")));
    await removeSource(A, s.id);
    expect((await A.supabase.from("found_jobs").select("id").eq("source_id", s.id)).data).toEqual([]);
    expect((await A.supabase.from("jobs").select("id").eq("id", saved.job.id)).data).toHaveLength(1);
  });

  it("is exported, frozen during deletion, and deleted with the account", async () => {
    const C = await makeUser();
    const s = await addSource(C, { board: "lever:export-test", company: "Export Co" });
    await checkSource(C, s.id, serve(leverPostings(2, "ex")));
    const f = (await listFound(C, { source: s.id })).rows[0];
    const out = await exportAll(C) as unknown as Record<string, unknown[]>;
    expect(out.job_sources).toHaveLength(1);
    expect(out.found_jobs).toHaveLength(2);

    expect((await rewind(s.id)).error).toBeNull();
    const begin = await C.supabase.rpc("begin_account_deletion");
    expect(begin.error).toBeNull();
    await expect(addSource(C, { board: "lever:another" })).rejects.toThrow(/being deleted/);
    await expect(dismissFound(C, f.id, true)).rejects.toThrow(/being deleted/);
    await expect(checkSource(C, s.id, serve(leverPostings(1, "ex")))).rejects.toThrow(/being deleted/);

    await deleteAccount(C);
    expect((await admin.from("job_sources").select("id").eq("user_id", C.userId)).data).toEqual([]);
    expect((await admin.from("found_jobs").select("id").eq("user_id", C.userId)).data).toEqual([]);
  });
});

describe("B3 matching found jobs", () => {
  async function approve(u: U, prefs: Record<string, string>) {
    await startManualDraft(u);
    await saveDraft(u, profileDataSchema.parse({ full_name: "Synthetic Candidate", location: "Bengaluru", facts: [{ id: "F1", kind: "experience", text: "Product manager for payments, 2018 to 2026" }] }), preferencesSchema.parse(prefs));
    await approveDraft(u);
  }
  const board = JSON.stringify([
    { id: "m-1", text: "Senior Product Manager", hostedUrl: "https://jobs.lever.co/x/m-1", categories: { location: "Bengaluru" }, workplaceType: "hybrid", salaryRange: { currency: "INR", interval: "per-year-salary", min: 4500000, max: 6000000 } },
    { id: "m-2", text: "Product Manager", hostedUrl: "https://jobs.lever.co/x/m-2", categories: { location: "Mumbai" }, workplaceType: "hybrid" },
    { id: "m-3", text: "Data Engineer", hostedUrl: "https://jobs.lever.co/x/m-3", categories: { location: "Bengaluru" }, workplaceType: "hybrid" },
  ]);

  it("matches each posting with reasons, filters by match, and keeps unknowns visible", async () => {
    const M = await makeUser();
    const s = await addSource(M, { board: "lever:match-test", company: "Match Co" });
    await checkSource(M, s.id, serve(board));
    expect(await refreshMatches(M)).toEqual({ profileVersion: null, stale: 0, updated: 0 });

    await approve(M, { desired_roles: "Product Manager", locations: "Bangalore", work_arrangement: "hybrid", salary_preference: "₹40 LPA" });
    const r = await refreshMatches(M);
    expect(r.stale).toBe(0);
    expect(r.updated).toBeGreaterThan(0);
    expect((await refreshMatches(M)).updated).toBe(0);
    const rows = (await listFound(M, { source: s.id })).rows;
    const by = Object.fromEntries(rows.map((f) => [f.external_id, f]));
    expect(by["m-1"].match_level).toBe("meets");
    expect(by["m-1"].match!.to_check).toBe(0);
    expect(by["m-2"].match_level).toBe("misses");
    expect(by["m-2"].match!.criteria.find((c) => c.topic === "Location")!.result).toBe("misses");
    expect(by["m-3"].match_level).toBe("misses");
    expect(by["m-1"].match_profile_version).toBe(r.profileVersion);

    expect((await listFound(M, { source: s.id, match: "meets" })).rows.map((f) => f.external_id)).toEqual(["m-1"]);
    expect((await listFound(M, { source: s.id, match: "misses" })).rows).toHaveLength(2);
  });

  it("works out matches again when they were stored under older rules", async () => {
    const M = await makeUser();
    const s = await addSource(M, { board: "lever:older-rules", company: "Older Rules Co" });
    await checkSource(M, s.id, serve(board));
    await approve(M, { desired_roles: "Product Manager", locations: "Bangalore" });
    await refreshMatches(M);
    const old = await admin.from("found_jobs").update({ match_level: "misses", match: { method: "preferences_v1", level: "misses", criteria: [], to_check: 0 } }).eq("source_id", s.id).eq("external_id", "m-1");
    expect(old.error).toBeNull();
    expect((await refreshMatches(M)).updated).toBe(1);
    expect((await listFound(M, { source: s.id, match: "meets" })).rows.map((f) => f.external_id)).toEqual(["m-1"]);
    expect((await refreshMatches(M)).updated).toBe(0);
  });

  it("recomputes after a new approved profile or a changed posting, and only then", async () => {
    const M = await makeUser();
    const s = await addSource(M, { board: "lever:rematch-test", company: "Rematch Co" });
    await checkSource(M, s.id, serve(board));
    await approve(M, { desired_roles: "Product Manager", locations: "Bangalore", work_arrangement: "hybrid", salary_preference: "₹40 LPA" });
    await refreshMatches(M);

    // Same postings again: matches stay current.
    await rewind(s.id);
    await checkSource(M, s.id, serve(board));
    const unchanged = await M.supabase.from("found_jobs").select("id").eq("source_id", s.id).is("match_profile_version", null);
    expect(unchanged.data).toEqual([]);

    // Mumbai posting moves to Bengaluru: only that one goes stale, then matches.
    await rewind(s.id);
    await checkSource(M, s.id, serve(board.replace('"Mumbai"', '"Bengaluru"')));
    const stale = await M.supabase.from("found_jobs").select("external_id").eq("source_id", s.id).is("match_profile_version", null);
    expect(stale.data).toEqual([{ external_id: "m-2" }]);
    await refreshMatches(M);
    expect((await listFound(M, { source: s.id, match: "meets" })).rows.map((f) => f.external_id).sort()).toEqual(["m-1", "m-2"]);

    // New preferences: everything is matched again against the new version.
    await approve(M, { desired_roles: "Data Engineer", locations: "Bangalore", work_arrangement: "hybrid", salary_preference: "" });
    const r2 = await refreshMatches(M);
    const rows = (await listFound(M, { source: s.id })).rows;
    expect(rows.every((f) => f.match_profile_version === r2.profileVersion)).toBe(true);
    expect(rows.find((f) => f.external_id === "m-3")!.match_level).toBe("meets");
  });

  it("keeps fit % and pay with each match, and sorts by pay: own currency, then others unconverted, then none", async () => {
    const M = await makeUser();
    const s = await addSource(M, { board: "lever:fit-pay", company: "Fit Pay Co" });
    const withUsd = JSON.stringify([...JSON.parse(board), { id: "m-4", text: "Product Manager", hostedUrl: "https://jobs.lever.co/x/m-4", categories: { location: "Remote" }, workplaceType: "remote", salaryRange: { currency: "USD", interval: "per-year-salary", min: 150000, max: 900000 } }]);
    await checkSource(M, s.id, serve(withUsd));
    await approve(M, { desired_roles: "Product Manager", locations: "Bangalore", salary_preference: "₹40 LPA" });
    const r = await refreshMatches(M);
    const by = Object.fromEntries((await listFound(M, { source: s.id })).rows.map((f) => [f.external_id, f]));
    expect(by["m-1"]).toMatchObject({ pay_currency: "INR", pay_year_max: 6_000_000, pay_home: true });
    expect(by["m-4"]).toMatchObject({ pay_currency: "USD", pay_year_max: 900_000, pay_home: false });
    expect(by["m-2"]).toMatchObject({ pay_currency: null, pay_rank: 0 });
    const checked = await M.supabase.from("found_jobs").select("fit_profile_version").eq("source_id", s.id);
    expect(checked.data!.every((f) => f.fit_profile_version === r.profileVersion)).toBe(true);
    // A bigger number in another currency still comes after pay in rupees.
    expect((await listFound(M, { source: s.id, sort: "pay" })).rows.map((f) => f.external_id).slice(0, 2)).toEqual(["m-1", "m-4"]);

    // A match recorded without fit (the scheduled board check) is worked out again on the next visit.
    await admin.from("found_jobs").update({ fit_profile_version: null }).eq("source_id", s.id).eq("external_id", "m-2");
    expect((await refreshMatches(M)).updated).toBe(1);
  });

  it("pages by fit and by pay with nothing skipped or repeated", async () => {
    const M = await makeUser();
    const s = await addSource(M, { board: "lever:sort-pages", company: "Sort Pages Co" });
    await checkSource(M, s.id, serve(leverPostings(70, "sp")));
    const rows = (await M.supabase.from("found_jobs").select("id").eq("source_id", s.id)).data!;
    // Few distinct values, so most rows tie and the newest-then-id order decides.
    await Promise.all(rows.map((f, i) => admin.from("found_jobs").update({ fit_pct: i % 3 ? (i * 7) % 101 : null, pay_year_max: i % 4 ? (i % 5) * 1_000_000 : null, pay_home: i % 2 === 0 }).eq("id", f.id)));
    for (const sort of ["fit", "pay"] as const) {
      const seen: { id: string; key: number[] }[] = [];
      let page = await listFound(M, { source: s.id, sort });
      for (;;) {
        seen.push(...page.rows.map((f) => ({ id: f.id, key: sort === "fit" ? [f.fit_rank] : [f.pay_rank, f.fit_rank] })));
        if (!page.older) break;
        page = await listFound(M, { source: s.id, sort }, page.older, "older");
      }
      expect(new Set(seen.map((x) => x.id)).size).toBe(70);
      expect(seen).toHaveLength(70);
      for (let i = 1; i < seen.length; i++) {
        const [a, b] = [seen[i - 1].key, seen[i].key];
        expect(a[0] > b[0] || (a[0] === b[0] && (a[1] ?? 0) >= (b[1] ?? 0))).toBe(true);
      }
      // And back again.
      const back = await listFound(M, { source: s.id, sort }, page.newer!, "newer");
      expect(back.rows.map((f) => f.id)).toEqual(seen.slice(0, 50).map((x) => x.id));
    }
  });

  it("refuses matches for another candidate's postings or profile", async () => {
    const M = await makeUser();
    const s = await addSource(M, { board: "lever:match-private", company: "Private Match Co" });
    await checkSource(M, s.id, serve(board));
    await approve(M, { desired_roles: "Product Manager", locations: "Bangalore" });
    const { profileVersion } = await refreshMatches(M);
    const theirs = (await listFound(M, { source: s.id })).rows[0];

    const N = await makeUser();
    await approve(N, { desired_roles: "Anything", locations: "Bangalore" });
    const nProfile = (await N.supabase.from("profile_versions").select("id").eq("status", "approved").single()).data!.id;
    const forged = await N.supabase.rpc("record_matches", { p_profile_version: nProfile, p_items: [{ id: theirs.id, level: "misses", match: {} }] });
    expect(forged.data).toBe(0);
    const borrowed = await N.supabase.rpc("record_matches", { p_profile_version: profileVersion, p_items: [] });
    expect(borrowed.error?.message).toMatch(/profile not found/);
    const after = (await listFound(M, { source: s.id })).rows.find((f) => f.id === theirs.id)!;
    expect(after.match_level).toBe(theirs.match_level);
  });
});
