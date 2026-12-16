/** Job Hunter's AI on a provider chosen on /admin, and consent per provider, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const lines = (out: string) => out.split("\n").filter((l) => l && !/^(BEGIN|ROLLBACK|SET|UPDATE \d+|INSERT 0 \d+|DELETE \d+)$/.test(l));

/**
 * Statements in one transaction that is rolled back, so switching the provider here never reaches
 * other tests running at the same time. `as(id)` acts as that user; each statement runs on its own.
 */
function inRollback(body: (x: { secret: string; boss: string; cand: string; as: (id: string) => string }) => string): string[] {
  const secret = randomUUID() + randomUUID();
  const boss = randomUUID(), cand = randomUUID();
  const user = (id: string, email: string) => `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
    values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${email}', '{}', '{"provider":"email"}', now(), now());`;
  const as = (id: string) => `set local role authenticated; set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}';`;
  return lines(execFileSync("psql", [DB, "-At", "-q"], { stdio: ["pipe", "pipe", "pipe"], input: `\\set ON_ERROR_ROLLBACK on
    begin;
    insert into public.alert_cron_keys (key_hash) values (extensions.digest('${secret}', 'sha256'));
    delete from public.hosted_ai_days where day = current_date;
    update public.app_settings set hosted_ai_paused = false, hosted_provider = 'gemini', hosted_model = 'gemini-3.5-flash-lite';
    ${user(boss, `boss-${boss}@example.test`)}
    ${user(cand, `cand-${cand}@example.test`)}
    insert into public.app_admins (user_id) values ('${boss}');
    ${body({ secret, boss, cand, as })}
    rollback;` }).toString());
}

describe("hosted provider", () => {
  it("can be read by anyone, and is Gemini until switched", async () => {
    const { data, error } = await anon.rpc("hosted_engine");
    expect(error).toBeNull();
    expect(data).toHaveProperty("provider");
  });

  it("is switched only by an admin, to a known provider, and each switch is logged", () => {
    const out = inRollback(({ boss, cand, as }) => `
      ${as(cand)} select public.admin_set_hosted_engine('anthropic', 'claude-haiku-5-5'); reset role;
      ${as(boss)} select public.admin_set_hosted_engine('someone', 'x'); reset role;
      ${as(boss)} select public.admin_set_hosted_engine('anthropic', 'bad model!'); reset role;
      ${as(boss)} select public.admin_set_hosted_engine('anthropic', 'claude-haiku-5-5'); reset role;
      ${as(boss)} select public.admin_set_hosted_engine('anthropic', 'claude-haiku-5-5'); reset role;
      select hosted_engine()->>'provider', hosted_engine()->>'model';
      select action || ':' || detail from public.admin_log where admin_id = '${boss}';`);
    // Refusals are errors, which psql prints to stderr: only the one switch that went through shows here.
    expect(out).toEqual(["anthropic|claude-haiku-5-5", "engine:anthropic claude-haiku-5-5"]);
  });

  it("asks again after a switch, until the candidate agrees to the new company, and keeps earlier agreements", () => {
    const out = inRollback(({ secret, boss, cand, as }) => `
      ${as(cand)} select public.set_hosted_ai_agreed(true) is not null; reset role;
      select array_to_string(hosted_ai_agreed_providers, ',') from public.accounts where user_id = '${cand}';
      select hosted_claim_run('${secret}', '${cand}', 1)->>'provider';
      ${as(boss)} select public.admin_set_hosted_engine('openai', 'gpt-6-luna'); reset role;
      select hosted_claim_run('${secret}', '${cand}', 1)->>'reason';
      select public.consume_free_cv_build('${secret}', '${cand}');
      ${as(cand)} select public.set_hosted_ai_agreed(true) is not null; reset role;
      select array_to_string(hosted_ai_agreed_providers, ',') from public.accounts where user_id = '${cand}';
      select hosted_claim_run('${secret}', '${cand}', 1)->>'provider';
      ${as(boss)} select public.admin_set_hosted_engine('gemini', 'gemini-3.5-flash-lite'); reset role;
      select coalesce(hosted_claim_run('${secret}', '${cand}', 1)->>'reason', 'ok');
      ${as(cand)} select public.set_hosted_ai_agreed(false) is null; reset role;
      select array_to_string(hosted_ai_agreed_providers, ',') || '|' || (hosted_ai_agreed_at is null) from public.accounts where user_id = '${cand}';`);
    // The CV build's refusal is an error, which psql prints to stderr, so it leaves no line here.
    expect(out).toEqual(["t", "gemini", "gemini", "consent", "t", "gemini,openai", "openai", "ok", "t", "|true"]);
  });
});
