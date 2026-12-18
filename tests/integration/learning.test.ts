/** Learning signals: what a candidate can record, what is refused, and what admins see, against LOCAL Supabase only. Synthetic data only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();

type U = { client: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `learn-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id };
}
// Letters only: labels with a run of digits are refused, and random hex sometimes has one.
const word = () => randomUUID().replace(/[^a-f]/g, "").slice(0, 8).padEnd(6, "q");
const record = (u: U, signals: object[], metrics: object | null = null) => u.client.rpc("record_learning", { p_metrics: metrics, p_signals: signals });
type Ready = { type: string; labels: number };
const readyOf = async (boss: U, type: string) => {
  const r = await boss.client.rpc("admin_learning_summary", { p_days: 90 });
  expect(r.error).toBeNull();
  return ((r.data as { ready: Ready[] }).ready.find((t) => t.type === type)?.labels) ?? 0;
};

describe("learning signals", () => {
  let boss: U;
  beforeAll(async () => {
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
  });

  it("are written only through record_learning, for the signed-in candidate, and only as short labels", async () => {
    const u = await makeUser();
    const n = await record(u, [
      { type: "cv_skill_added", label: "Power Plant Operations", display: "Power Plant Operations", meta: { file_ext: "doc", secret: "dropped" } },
      { type: "cv_heading_unmatched", label: "call me on +91 98765 43210" },
      { type: "cv_heading_unmatched", label: "asha@example.test" },
      { type: "cv_heading_unmatched", label: "see https://example.test/cv" },
      { type: "cv_heading_unmatched", label: "this is a whole sentence from somebody's CV that goes on" },
      { type: "made_up", label: "anything" },
    ], { file_ext: "doc", name_correct: true, headline_correct: false, dates_correct: true, skills_drafted: 10, skills_kept: 7, skills_removed: 3, skills_added: 2, roles_manual: 1 });
    expect(n.error).toBeNull();
    expect(n.data).toBe(1);
    const rows = (await u.client.from("learning_signals").select("normalized_label, raw_display_label, source_meta, status")).data!;
    expect(rows).toEqual([{ normalized_label: "power plant operations", raw_display_label: "Power Plant Operations", source_meta: { file_ext: "doc" }, status: "new" }]);
    expect((await u.client.from("cv_parse_metrics").select("file_ext, skills_kept")).data).toEqual([{ file_ext: "doc", skills_kept: 7 }]);
    // Nothing is written or reviewed directly, not even their own rows.
    expect((await u.client.from("learning_signals").insert({ user_id: u.userId, signal_type: "cv_skill_added", normalized_label: "x" })).error).not.toBeNull();
    await u.client.from("learning_signals").update({ status: "approved" }).eq("user_id", u.userId);
    expect(sql(`select status from public.learning_signals where user_id = '${u.userId}'`)).toBe("new");
    // Another candidate sees none of it.
    const other = await makeUser();
    expect((await other.client.from("learning_signals").select("id")).data).toEqual([]);
    // Deleted with the account.
    await admin.auth.admin.deleteUser(u.userId);
    expect(sql(`select count(*) from public.learning_signals where user_id = '${u.userId}'`)).toBe("0");
    expect(sql(`select count(*) from public.cv_parse_metrics where user_id = '${u.userId}'`)).toBe("0");
  });

  it("skip employers the catalog already has", async () => {
    const tag = word();
    sql(`insert into public.catalog_companies (provider, board, company) values ('greenhouse', 'lrn-${tag}', 'Lantern ${tag} Pvt Ltd')`);
    const u = await makeUser();
    const r = await record(u, [
      { type: "external_job_company", label: `lantern ${tag}` },
      { type: "external_job_company", label: "someone else", meta: { provider: "greenhouse", board: `LRN-${tag}` } },
      { type: "external_job_company", label: `harbour ${tag}`, meta: { host: "harbour.example.test" } },
    ]);
    expect(r.data).toBe(1);
  });

  it("show admins a label only once 3 people have it, leaving out accounts in the bin or being deleted", async () => {
    const counted = `zircon ${word()}`;
    const notYet = `basalt ${word()}`;
    const before = await readyOf(boss, "cv_skill_added");
    const people = await Promise.all(Array.from({ length: 5 }, makeUser));
    for (const p of people.slice(0, 3)) await record(p, [{ type: "cv_skill_added", label: counted }]);
    // Only 2 people who count: the other two are in the bin and being deleted.
    for (const p of [people[3], people[4], people[0], people[1]]) await record(p, [{ type: "cv_skill_added", label: notYet }]);
    sql(`insert into public.admin_bin (user_id) values ('${people[3].userId}')`);
    sql(`insert into public.account_deletions (user_id) values ('${people[4].userId}')`);
    expect(await readyOf(boss, "cv_skill_added")).toBe(before + 1);
    // No user ids leave the summary, and only admins may read it.
    const raw = JSON.stringify((await boss.client.rpc("admin_learning_summary", { p_days: 90 })).data);
    for (const p of people) expect(raw).not.toContain(p.userId);
    expect((await people[0].client.rpc("admin_learning_summary", { p_days: 90 })).error).not.toBeNull();
  });
});
