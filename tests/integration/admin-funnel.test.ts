/** /admin's candidate funnel, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");

const as = (id: string, q: string) => `set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}'; set local role authenticated; ${q}; reset role;`;

/**
 * Inside a rolled-back transaction, five people in their own folder:
 *  a: uploaded a CV, last signed in a month ago.
 *  b: approved profile, a prepared document, two jobs (one applied), signed in today.
 *  c: built a CV (draft profile only), changed a job's stage 2 days ago.
 *  d: signed up only, a month ago.
 *  e: approved profile and applied, but in the bin, so left out.
 */
function run(query: (v: { boss: string; plain: string; folder: string }) => string) {
  const ids = Object.fromEntries(["boss", "plain", "a", "b", "c", "d", "e"].map((k) => [k, randomUUID()]));
  const folder = `T${randomUUID().slice(0, 8)}`;
  const user = (id: string, signedIn: string) => `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, last_sign_in_at)
    values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'u-${id}@example.test', '{}', '{}', now(), now(), ${signedIn});`;
  const job = (id: string, uid: string) => `insert into public.jobs (id, user_id, title, company) values ('${id}', '${uid}', 'Role', 'Co');`;
  const profile = (uid: string, status: string) => `insert into public.profile_versions (user_id, version, status, data) values ('${uid}', 1, '${status}', '{}');`;
  const [jb1, jb2, jc, je] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const month = "now() - interval '30 days'";
  const sql = `\\set ON_ERROR_ROLLBACK on
    begin;
    ${user(ids.boss, "now()")} ${user(ids.plain, "now()")}
    ${user(ids.a, month)} ${user(ids.b, "now()")} ${user(ids.c, month)} ${user(ids.d, month)} ${user(ids.e, "now()")}
    insert into public.app_admins (user_id) values ('${ids.boss}');
    update public.accounts set admin_batch = '${folder}' where user_id in ('${ids.a}', '${ids.b}', '${ids.c}', '${ids.d}', '${ids.e}');
    insert into public.cv_documents (user_id, storage_path, filename, mime_type, size_bytes, parse_status) values ('${ids.a}', 'x/cv.pdf', 'cv.pdf', 'application/pdf', 10, 'parsed');
    ${profile(ids.b, "approved")} ${profile(ids.c, "draft")} ${profile(ids.e, "approved")}
    ${job(jb1, ids.b)} ${job(jb2, ids.b)} ${job(jc, ids.c)} ${job(je, ids.e)}
    insert into public.document_versions (user_id, job_id, profile_version_id, kind, content, origin)
      select '${ids.b}', '${jb1}', id, 'cover_letter', '{}', 'manual' from public.profile_versions where user_id = '${ids.b}';
    insert into public.applications (user_id, job_id, stage, applied_at) values
      ('${ids.b}', '${jb1}', 'applied', now()), ('${ids.b}', '${jb2}', 'saved', null), ('${ids.c}', '${jc}', 'saved', null), ('${ids.e}', '${je}', 'applied', now());
    insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, created_at)
      select '${ids.c}', id, 'stage_changed', 'saved', 'preparing', now() - interval '2 days' from public.applications where user_id = '${ids.c}';
    insert into public.admin_bin (user_id, binned_by) values ('${ids.e}', '${ids.boss}');
    ${query({ boss: ids.boss, plain: ids.plain, folder })}
    rollback;`;
  const r = spawnSync("psql", [DB, "-At", "-q"], { encoding: "utf8", input: sql });
  return { out: r.stdout.split("\n").filter(Boolean), errors: r.stderr };
}

describe("the candidate funnel on /admin", () => {
  it("counts each step for a folder, leaving out people in the bin", () => {
    const { out, errors } = run(({ boss, folder }) => as(boss, `select public.admin_funnel('{"batch": "${folder}"}')`));
    expect(errors).toBe("");
    expect(JSON.parse(out.at(-1)!)).toEqual({
      signed_up: 4, cv_in: 3, approved: 1, prepared: 1, applied: 1, active_7d: 2, applications: 3, applications_applied: 1,
    });
  });

  it("filters by join link, and refuses anyone who is not an admin", () => {
    const { out, errors } = run(({ boss, plain, folder }) => `
      ${as(boss, `select public.admin_funnel('{"batch": "${folder}", "source": "no-such-link"}')->>'signed_up'`)}
      ${as(plain, "select public.admin_funnel()")}`);
    expect(out.at(-1)).toBe("0");
    expect(errors).toMatch(/not allowed/);
  });
});
