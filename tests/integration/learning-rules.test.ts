/** Learning rules: the review queue, approving labels into rules, and turning rules off, against LOCAL Supabase only. Synthetic data only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { loadReaderRules } from "@/lib/services/learning-rules";
import { draftProfileFromText } from "@/lib/cv/parse";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();

type U = { client: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `rules-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id };
}
const record = (u: U, signals: object[]) => u.client.rpc("record_learning", { p_metrics: null, p_signals: signals });
type Row = { signal_type: string; normalized_label: string; people: number };
const queue = async (boss: U, type: string | null = null) => {
  const r = await boss.client.rpc("admin_learning_queue", { p_type: type });
  expect(r.error).toBeNull();
  return r.data as Row[];
};
// Letters only: labels with digit runs are refused.
const word = () => randomUUID().replace(/[^a-f]/g, "").slice(0, 8).padEnd(6, "q");

describe("learning rules", () => {
  let boss: U;
  let people: U[];
  beforeAll(async () => {
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
    people = await Promise.all(Array.from({ length: 5 }, makeUser));
  });

  it("queue a label only once 3 people who count have it, and only for admins", async () => {
    const three = `zircon ${word()}`;
    const two = `basalt ${word()}`;
    for (const p of people.slice(0, 3)) await record(p, [{ type: "cv_skill_added", label: three }]);
    for (const p of [people[0], people[1], people[3], people[4]]) await record(p, [{ type: "cv_skill_added", label: two }]);
    sql(`insert into public.admin_bin (user_id) values ('${people[3].userId}') on conflict do nothing`);
    sql(`insert into public.account_deletions (user_id) values ('${people[4].userId}') on conflict do nothing`);
    const rows = await queue(boss, "cv_skill_added");
    expect(rows.find((r) => r.normalized_label === three)?.people).toBe(3);
    expect(rows.some((r) => r.normalized_label === two)).toBe(false);
    expect(JSON.stringify(rows)).not.toContain(people[0].userId);
    expect((await people[0].client.rpc("admin_learning_queue", { p_type: null })).error).not.toBeNull();
    expect((await people[0].client.rpc("admin_review_learning", { p_type: "cv_skill_added", p_label: three, p_approve: true })).error).not.toBeNull();
    sql(`delete from public.admin_bin where user_id = '${people[3].userId}'; delete from public.account_deletions where user_id = '${people[4].userId}'`);
  });

  it("approve a heading into a rule the CV reader uses on the next read, logged, and undone by turning it off", async () => {
    const heading = `Field ${word()} Craft`;
    const label = heading.toLowerCase();
    for (const p of people.slice(0, 3)) await record(p, [{ type: "cv_heading_unmatched", label, display: heading }]);
    const cv = `Asha Verma\nasha@example.test\n${heading}\nWelding, Rigging\nEducation\nB.Tech, Synthetic College, 2015`;
    expect(draftProfileFromText(cv, new Date(), await loadReaderRules(people[0].client)).data.skills).not.toContain("Welding");

    // A heading needs its section.
    expect((await boss.client.rpc("admin_review_learning", { p_type: "cv_heading_unmatched", p_label: label, p_approve: true })).error?.message).toMatch(/choose a section/);
    const ok = await boss.client.rpc("admin_review_learning", { p_type: "cv_heading_unmatched", p_label: label, p_approve: true, p_section: "skills" });
    expect(ok.error).toBeNull();
    expect(sql(`select count(*) from public.learning_signals where normalized_label = '${label}' and status = 'approved'`)).toBe("3");
    expect(sql(`select action from public.admin_log where admin_id = '${boss.userId}' order by id desc limit 1`)).toBe("learning_approve");
    expect((await queue(boss)).some((r) => r.normalized_label === label)).toBe(false);

    // Any signed-in reader picks it up at once: no cache, no deploy.
    expect(draftProfileFromText(cv, new Date(), await loadReaderRules(people[0].client)).data.skills).toEqual(expect.arrayContaining(["Welding", "Rigging"]));
    // Nobody writes the rule table directly.
    expect((await people[0].client.from("parser_heading_aliases").insert({ alias_normalized: "x", display_label: "x", canonical_section: "skills" })).error).not.toBeNull();

    const rules = (await boss.client.rpc("admin_list_learning_rules")).data as { headings: { id: string; label: string }[] };
    const id = rules.headings.find((h) => h.label === heading)!.id;
    expect((await people[0].client.rpc("admin_set_learning_rule", { p_kind: "heading", p_id: id, p_active: false })).error).not.toBeNull();
    expect((await boss.client.rpc("admin_set_learning_rule", { p_kind: "heading", p_id: id, p_active: false })).error).toBeNull();
    expect(draftProfileFromText(cv, new Date(), await loadReaderRules(people[0].client)).data.skills).not.toContain("Welding");
  });

  it("approve added skills as finds and removed ones as suppressions, and ignore leaves no rule", async () => {
    const added = `Kiln ${word()} Firing`;
    const removed = `glaze ${word()}`;
    const junk = `noise ${word()}`;
    for (const p of people.slice(0, 3)) {
      await record(p, [
        { type: "cv_skill_added", label: added.toLowerCase(), display: added },
        { type: "cv_skill_removed", label: removed, display: removed },
        { type: "cv_skill_added", label: junk, display: junk },
      ]);
    }
    expect((await boss.client.rpc("admin_review_learning", { p_type: "cv_skill_added", p_label: added.toLowerCase(), p_approve: true })).error).toBeNull();
    expect((await boss.client.rpc("admin_review_learning", { p_type: "cv_skill_removed", p_label: removed, p_approve: true })).error).toBeNull();
    expect((await boss.client.rpc("admin_review_learning", { p_type: "cv_skill_added", p_label: junk, p_approve: false })).error).toBeNull();
    const rules = await loadReaderRules(people[1].client);
    expect(rules.skills.add).toContain(added);
    expect(rules.skills.suppress).toContain(removed);
    expect([...rules.skills.add, ...rules.skills.suppress]).not.toContain(junk);
    expect(sql(`select distinct status from public.learning_signals where normalized_label = '${junk}'`)).toBe("ignored");
    // A label once reviewed cannot be reviewed again.
    expect((await boss.client.rpc("admin_review_learning", { p_type: "cv_skill_added", p_label: junk, p_approve: true })).error?.message).toMatch(/label not found/);
  });

  it("approve a missing company into the catalog", async () => {
    const name = `Harbour ${word()}`;
    const board = `hb-${word()}`;
    for (const p of people.slice(0, 3)) await record(p, [{ type: "external_job_company", label: name.toLowerCase(), display: name }]);
    expect((await boss.client.rpc("admin_review_learning", { p_type: "external_job_company", p_label: name.toLowerCase(), p_approve: true })).error?.message).toMatch(/give the job board/);
    const r = await boss.client.rpc("admin_review_learning", { p_type: "external_job_company", p_label: name.toLowerCase(), p_approve: true, p_provider: "greenhouse", p_board: board });
    expect(r.error).toBeNull();
    expect(sql(`select company from public.catalog_companies where board = '${board}'`)).toBe(name);
  });
});
