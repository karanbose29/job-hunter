/** Runs against LOCAL Supabase only: what the Hunt page lists, as jobs move from match to Ready to Applied. Synthetic data only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { addJob, listBoard, moveStage } from "@/lib/services/applications";
import { listQueue, listReady, pipelineCounts } from "@/lib/services/hunt-page";
import { dismissFound, saveFound } from "@/lib/services/sources";
import type { Ctx } from "@/lib/services/types";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter((m) => m !== null).map((m) => [m[1], m[2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const opts = { auth: { persistSession: false } };
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, opts);

async function makeUser(): Promise<Ctx> {
  const creds = { email: `test-${randomUUID()}@example.test`, password: randomUUID() };
  const { data, error } = await admin.auth.admin.createUser({ ...creds, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  expect((await supabase.auth.signInWithPassword(creds)).error).toBeNull();
  return { supabase, userId: data.user.id };
}
const offline = (async () => { throw new Error("no board in tests"); }) as never;

let A: Ctx;
let B: Ctx;
let pv: string;
const found: Record<string, string> = {};
beforeAll(async () => {
  [A, B] = await Promise.all([makeUser(), makeUser()]);
  const p = await admin.from("profile_versions").insert({
    user_id: A.userId, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {},
    data: { full_name: "Asha Example", headline: "Product manager", location: "Pune", skills: ["SQL"], facts: [{ id: "F1", kind: "summary", text: "Six years in payments products" }] },
  }).select("id").single();
  if (p.error) throw p.error;
  pv = p.data.id;
  const src = await admin.from("job_sources").insert({ user_id: A.userId, provider: "lever", board: "hunt-page", company: "Queue Co" }).select("id").single();
  if (src.error) throw src.error;
  const row = (title: string, level: string) => ({
    user_id: A.userId, source_id: src.data.id, external_id: title, title, company: "Queue Co", location: "Pune", url: "https://jobs.lever.co/hunt-page/1", summary: "",
    match_level: level, match_profile_version: pv, match: { method: "preferences_v1", level, criteria: [], to_check: 0, skills: ["SQL"] },
  });
  const rows = await admin.from("found_jobs").insert([row("Partly", "partly"), row("Best", "meets"), row("Outside", "misses")]).select("id, title");
  if (rows.error) throw rows.error;
  for (const r of rows.data) found[r.title] = r.id;
});
afterAll(async () => { await Promise.all([A, B].map((u) => admin.auth.admin.deleteUser(u.userId))); });

it("queues fitting matches best first, then the candidate's own saved jobs, and only theirs", async () => {
  const { job } = await addJob(A, { title: "Added by hand", company: "Own Co", source_url: "https://own.example.com/1", description: "SQL." });
  const q = await listQueue(A, pv);
  expect(q.items.map((i) => [i.title, i.source, i.jobId])).toEqual([["Best", "Company board", null], ["Partly", "Company board", null], ["Added by hand", "Shared", job.id]]);
  expect(q.matches).toBe(2);
  expect(q.items[0]).toMatchObject({ location: "Pune", match: { skills: ["SQL"] } });
  expect((await listQueue(A, null)).items.map((i) => i.title)).toEqual(["Added by hand"]);
  expect((await listQueue(B, pv)).items).toEqual([]);
});

it("keeps a saved match in the queue until it is prepared, and drops skipped ones", async () => {
  const { job, application } = await saveFound(A, found.Best, offline);
  expect((await listQueue(A, pv)).items.find((i) => i.title === "Best")?.jobId).toBe(job.id);
  await dismissFound(A, found.Partly, true);
  expect((await listQueue(A, pv)).items.map((i) => i.title)).toEqual(["Best", "Added by hand"]);

  await moveStage(A, application.id, "preparing");
  expect((await listQueue(A, pv)).items.map((i) => i.title)).toEqual(["Added by hand"]);
  const ready = await listReady(A);
  expect(ready.items).toMatchObject([{ job: { title: "Best" }, drafts: 0, approved: 0 }]);
  expect((await listReady(B)).total).toBe(0);
});

it("never loses a match saved while the queue is being read", async () => {
  const p = async (n: number) => {
    const src = await admin.from("job_sources").select("id").eq("user_id", A.userId).single();
    const title = `Racing ${n}`;
    const row = await admin.from("found_jobs").insert({
      user_id: A.userId, source_id: src.data!.id, external_id: title, title, company: "Queue Co", url: "https://jobs.lever.co/hunt-page/2", summary: "",
      match_level: "meets", match_profile_version: pv, match: { method: "preferences_v1", level: "meets", criteria: [], to_check: 0 },
    }).select("id").single();
    // Save it just before the queue's nth read of the database.
    let reads = 0;
    const racing: Ctx = { ...A, supabase: new Proxy(A.supabase, {
      get: (t, k) => k !== "from" ? Reflect.get(t, k) : (table: string) => {
        const q = t.from(table);
        return new Proxy(q, { get: (b, m) => m !== "select" ? Reflect.get(b, m) : (...args: [string]) => {
          const built = b.select(...args);
          if (++reads !== n) return built;
          const then = built.then.bind(built);
          built.then = ((ok: never, no: never) => saveFound(A, row.data!.id, offline).then(() => then(ok, no))) as never;
          return built;
        } });
      },
    }) };
    const items = (await listQueue(racing, pv)).items.filter((i) => i.title === title);
    expect(items, `save before read ${n}`).toHaveLength(1);
    const { data } = await A.supabase.from("jobs").select("id").eq("title", title).single();
    await A.supabase.from("jobs").delete().eq("id", data!.id);
    await admin.from("found_jobs").delete().eq("id", row.data!.id);
  };
  for (const n of [1, 2, 3]) await p(n);
});

it("moves a Ready package to Applied on Track, dated now", async () => {
  const { application } = (await listReady(A)).items[0];
  const before = Date.now() - 5000;
  const moved = await moveStage(A, application.id, "applied");
  expect(new Date(moved.applied_at!).getTime()).toBeGreaterThan(before);
  expect((await listReady(A)).total).toBe(0);
  expect(await pipelineCounts(A)).toEqual({ applied: 1, interviewing: 0, total: 2 });
  const board = await listBoard(A);
  expect(board.columns.find((c) => c.column === "applied")?.cards.map((c) => c.job.title)).toEqual(["Best"]);
});
