/** Test accounts on /admin (migration 20270104100000_test_accounts.sql), against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");

const as = (id: string, q: string) => `set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}'; set local role authenticated; ${q}; reset role;`;

/** Inside a rolled-back transaction: an admin, and three people in one folder (a, b, c). */
function run(query: (v: { boss: string; a: string; b: string; c: string; folder: string }) => string) {
  const ids = Object.fromEntries(["boss", "a", "b", "c"].map((k) => [k, randomUUID()]));
  const folder = `T${randomUUID().slice(0, 8)}`;
  const user = (id: string) => `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
    values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'u-${id}@example.test', '{}', '{}', now(), now());`;
  const sql = `\\set ON_ERROR_ROLLBACK on
    begin;
    ${user(ids.boss)} ${user(ids.a)} ${user(ids.b)} ${user(ids.c)}
    insert into public.app_admins (user_id) values ('${ids.boss}');
    update public.accounts set admin_batch = '${folder}' where user_id in ('${ids.a}', '${ids.b}', '${ids.c}');
    ${query({ boss: ids.boss, a: ids.a, b: ids.b, c: ids.c, folder })}
    rollback;`;
  const r = spawnSync("psql", [DB, "-At", "-q"], { encoding: "utf8", input: sql });
  return { out: r.stdout.split("\n").filter(Boolean), errors: r.stderr };
}

describe("test accounts", () => {
  it("are marked by an admin, logged, and left out of the funnel when asked", () => {
    const { out, errors } = run(({ boss, a, folder }) => as(boss, `
      select public.admin_set_test('${a}', true);
      select public.admin_set_test('${a}', true);
      select jsonb_array_length(public.admin_person('${a}')->'history');
      select public.admin_funnel('{"batch": "${folder}"}')->>'signed_up';
      select public.admin_funnel('{"batch": "${folder}", "kind": "real"}')->>'signed_up';
      select public.admin_list_people('{"batch": "${folder}", "kind": "test"}')->>'total';
      select (public.admin_person('${a}')->>'is_test');
      select (public.admin_summary()->>'tests')::int >= 1`));
    expect(errors).toBe("");
    // Marking twice logs once; 3 in the folder, 2 real, 1 test.
    expect(out.slice(-6)).toEqual(["1", "3", "2", "1", "true", "t"]);
  });

  it("can be turned back into a real account", () => {
    const { out, errors } = run(({ boss, b, folder }) => as(boss, `
      select public.admin_set_test('${b}', true);
      select public.admin_set_test('${b}', false);
      select public.admin_list_people('{"batch": "${folder}", "kind": "real"}')->>'total'`));
    expect(errors).toBe("");
    expect(out.at(-1)).toBe("3");
  });

  it("cannot be set by the candidate or by anyone who is not an admin", () => {
    const { out, errors } = run(({ a, c }) => `
      ${as(a, `select public.admin_set_test('${c}', true)`)}
      ${as(a, `update public.accounts set is_test = true where user_id = '${a}' returning user_id`)}
      ${as(a, `select is_test from public.accounts where user_id = '${a}'`)}`);
    expect(errors).toMatch(/not allowed/);
    expect(out.at(-1)).toBe("f");
  });
});
