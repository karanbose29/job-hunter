/** CV replay against LOCAL Supabase only: who can read CVs for it, which are left out, and what is kept. Synthetic data only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { runCvReplay } from "@/lib/services/cv-replay";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const SECRET = `replay-test-${randomUUID()}-${randomUUID()}`;
// CV ids above every random one, so a page after FLOOR holds only this test's CVs (and earlier runs').
const FLOOR = "ffffffff-ffff-4fff-8fff-000000000000";
const highId = () => `ffffffff-ffff-4fff-8fff-${randomUUID().replace(/-/g, "").slice(0, 12)}`;

type U = { client: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `replay-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id };
}
const CV_TEXT = "Asha Verma\nasha@example.test\nOperations Manager\nSkills\nExcel, SAP\nExperience\nOperations Manager, Synthetic Mills\nJan 2020 - Present";
const profile = (name: string, skills: string[]) => JSON.stringify({ full_name: name, email: "asha@example.test", phone: "", headline: "Operations Manager", location: "", years_experience: null, skills, facts: [] }).replace(/'/g, "''");
function storeCv(u: U, versions: { name: string; skills: string[] }[]): string {
  const id = highId();
  sql(`insert into public.cv_documents (id, user_id, storage_path, filename, mime_type, size_bytes, parse_status, extracted_text)
       values ('${id}', '${u.userId}', '${u.userId}/${id}.pdf', 'cv.pdf', 'application/pdf', 100, 'parsed', '${CV_TEXT}')`);
  versions.forEach((v, i) => sql(`insert into public.profile_versions (user_id, version, status, data, source_cv_id, approved_at)
       values ('${u.userId}', ${i + 1}, 'approved', '${profile(v.name, v.skills)}', '${id}', now())`));
  return id;
}
type Row = { cv_id: string; approved: { full_name: string } };
const page = async (secret: string) => anon.rpc("cv_replay_batch", { p_secret: secret, p_after: FLOOR, p_limit: 100 });

describe("CV replay", () => {
  let boss: U;
  beforeAll(async () => {
    sql(`insert into public.alert_cron_keys (key_hash) values (extensions.digest('${SECRET}', 'sha256')) on conflict do nothing`);
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
  });

  it("hands CVs only to the nightly job's secret, with the first approved profile, leaving out the bin and deleting accounts", async () => {
    const [kept, binned, deleting] = await Promise.all([makeUser(), makeUser(), makeUser()]);
    const keptCv = storeCv(kept, [{ name: "Asha Verma", skills: ["Excel"] }, { name: "Asha V. (edited later)", skills: ["Excel", "SAP"] }]);
    const binnedCv = storeCv(binned, [{ name: "Asha Verma", skills: [] }]);
    const deletingCv = storeCv(deleting, [{ name: "Asha Verma", skills: [] }]);
    sql(`insert into public.admin_bin (user_id) values ('${binned.userId}')`);
    sql(`insert into public.account_deletions (user_id) values ('${deleting.userId}')`);

    expect((await page("wrong-secret-that-is-long-enough-to-count")).error).not.toBeNull();
    expect((await kept.client.rpc("cv_replay_batch", { p_secret: SECRET, p_after: FLOOR, p_limit: 100 })).error).not.toBeNull();
    const r = await page(SECRET);
    expect(r.error).toBeNull();
    const rows = r.data as Row[];
    expect(rows.find((x) => x.cv_id === keptCv)?.approved.full_name).toBe("Asha Verma");
    expect(rows.some((x) => x.cv_id === binnedCv || x.cv_id === deletingCv)).toBe(false);
  });

  it("keeps one row of totals that only admins read, with no CV text or names", async () => {
    const u = await makeUser();
    storeCv(u, [{ name: "Asha Verma", skills: ["Excel", "SAP"] }]);
    const run = await runCvReplay({ anon, secret: SECRET, source: "manual_admin", budgetMs: 4_000 });
    expect(run.evaluated).toBeGreaterThan(0);
    const latest = (await boss.client.rpc("admin_cv_replay_runs", { p_limit: 1 })).data as Record<string, unknown>[];
    expect(latest[0]).toMatchObject({ run_source: "manual_admin", profiles_evaluated: run.evaluated });
    const kept = JSON.stringify(latest[0]);
    expect(kept).not.toMatch(/Asha|example\.test|Synthetic Mills|Excel/);
    expect((await u.client.rpc("admin_cv_replay_runs", { p_limit: 1 })).error).not.toBeNull();
    expect((await u.client.from("cv_replay_runs").select("id")).data ?? []).toEqual([]);
    expect((await anon.rpc("cv_replay_record", { p_secret: "nope-this-is-not-the-secret-at-all-no", p_run: { run_source: "manual_admin" } })).error).not.toBeNull();
  });
});
