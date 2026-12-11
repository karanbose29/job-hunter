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
import { addSource, checkSource, dismissFound, listFound, listSources, removeSource, saveFound } from "@/lib/services/sources";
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
