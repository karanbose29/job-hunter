/** /admin's AI use: recording calls, the summary, prices and budget, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");

/**
 * Run statements in a transaction that is rolled back, with a cron secret, an admin and a plain
 * account, and no calls recorded yet, so the totals below are exact.
 */
function inRollback(body: (v: { secret: string; boss: string; plain: string }) => string): string[] {
  const secret = randomUUID() + randomUUID();
  const boss = randomUUID(), plain = randomUUID();
  const user = (id: string) => `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
    values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'u-${id}@example.test', '{}', '{}', now(), now());`;
  const run = spawnSync("psql", [DB, "-At", "-q"], { encoding: "utf8", input: `\\set ON_ERROR_ROLLBACK on
    begin;
    insert into public.alert_cron_keys (key_hash) values (extensions.digest('${secret}', 'sha256'));
    ${user(boss)} ${user(plain)}
    insert into public.app_admins (user_id) values ('${boss}');
    delete from public.hosted_ai_calls;
    update public.app_settings set ai_prices = '{}', ai_budget_usd = 20, ai_budget_since = current_date;
    ${body({ secret, boss, plain })}
    rollback;` });
  lastErrors = run.stderr;
  return run.stdout.split("\n").filter(Boolean);
}
/** What psql printed to stderr in the last run: errors and notices. */
let lastErrors = "";
const as = (id: string, q: string) => `set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}'; set local role authenticated; ${q}; reset role;`;
const asAnon = (q: string) => `set local role anon; ${q}; reset role;`;
const tryIt = (q: string) => `do $t$ begin perform ${q}; raise notice 'ran'; exception when others then raise notice 'refused: %', sqlerrm; end $t$;`;

describe("AI use on /admin", () => {
  it("records calls only with the cron secret, and the table is closed to everyone else", () => {
    const err = (q: string) => { inRollback(() => q); return lastErrors; };
    expect(err(asAnon(`select public.hosted_record_call('wrong-secret-wrong-secret-wrong-secret', 'prepare', 'gemini', 'm', 1, 1, 1, true)`))).toMatch(/not allowed/);
    expect(err(asAnon("select count(*) from public.hosted_ai_calls"))).toMatch(/permission denied/);
    const out = inRollback(({ secret }) => asAnon(`select public.hosted_record_call('${secret}', 'prepare', 'gemini', 'gemini-3.5-flash-lite', 1, 6000, 3000, true)`) + " select count(*) from public.hosted_ai_calls;");
    expect(out.at(-1)).toBe("1");
  });

  it("sums today, the last 7 days, this month and all time, with cost from the prices set", () => {
    const out = inRollback(({ secret, boss }) => `
      ${asAnon(`select public.hosted_record_call('${secret}', 'prepare', 'gemini', 'gemini-3.5-flash-lite', 1, 6000, 3000, true)`)}
      ${asAnon(`select public.hosted_record_call('${secret}', 'test', 'openai', 'gpt-6-luna', 0, 1000, 500, false)`)}
      insert into public.hosted_ai_calls (at, kind, provider, model, units, input_tokens, output_tokens, ok) values
        (now() - interval '3 days', 'adapt', 'gemini', 'gemini-3.5-flash-lite', 0.25, 4000, 1000, true),
        (now() - interval '400 days', 'cv_build', 'gemini', 'gemini-3.5-flash-lite', 0, 2000, 2000, true);
      ${as(boss, "select public.admin_set_ai_price('gemini', 'gemini-3.5-flash-lite', 0.10, 0.40)")}
      ${as(boss, "select public.admin_set_ai_budget(20, current_date - 10)")}
      ${as(boss, `select w->>'key', w->>'calls', w->>'failed', w->>'units', w->>'input', w->>'output', round((w->>'cost')::numeric, 6), w->>'unpriced', w->'by_kind'->'prepare'->>'calls'
        from jsonb_array_elements(public.admin_ai_usage()->'windows') w`)}
      ${as(boss, "select round((public.admin_ai_usage()->'budget'->>'spent')::numeric, 6), public.admin_ai_usage()->'budget'->>'unpriced'")}`);
    expect(out.slice(-5)).toEqual([
      "today|2|1|1.00|7000|3500|0.001800|1|1",
      "week|3|1|1.25|11000|4500|0.002600|1|1",
      "month|" + out.find((l) => l.startsWith("month|"))!.split("|").slice(1).join("|"),
      "total|4|1|1.25|13000|6500|0.003600|1|1",
      "0.002600|1",
    ]);
    // This month holds the 3-day-old adapt only when it is past the 3rd of the month.
    expect(out.find((l) => l.startsWith("month|"))).toMatch(new Date().getUTCDate() > 3 ? /^month\|3\|/ : /^month\|[23]\|/);
  });

  it("refuses anyone who is not an admin, and bad prices or budgets", () => {
    const out = inRollback(({ plain, boss }) => [
      as(plain, tryIt("public.admin_ai_usage()")),
      as(plain, tryIt("public.admin_set_ai_price('gemini', 'm', 1, 1)")),
      as(plain, tryIt("public.admin_set_ai_budget(5, current_date)")),
      as(boss, tryIt("public.admin_set_ai_price('gemini', 'm', 1, null)")),
      as(boss, tryIt("public.admin_set_ai_price('gemini', 'm', 5000, 1)")),
      as(boss, tryIt("public.admin_set_ai_price('nope', 'm', 1, 1)")),
      as(boss, tryIt("public.admin_set_ai_budget(20, current_date + 1)")),
      as(boss, tryIt("public.admin_set_ai_budget(-1, current_date)")),
      as(boss, tryIt("public.admin_set_ai_price('gemini', 'm', 1, 2)")),
      as(boss, tryIt("public.admin_set_ai_price('gemini', 'm', null, null)")),
      "select ai_prices::text from public.app_settings;",
      "select action || ' ' || detail from public.admin_log where action like 'ai_%' order by id desc limit 2;",
    ].join("\n"));
    expect(lastErrors.match(/refused: [^\n]*/g)).toEqual([
      "refused: not allowed", "refused: not allowed", "refused: not allowed",
      "refused: give both prices", "refused: price out of range", "refused: unknown provider",
      "refused: bad start date", "refused: budget out of range",
    ]);
    expect(out).toEqual([
      "{}",
      "ai_price gemini m",
      "ai_price gemini m 1 2",
    ]);
  });
});
