/**
 * Top-up runs, Job Hunter Insiders and friend invites (migration 20270106100000_referrals_insiders.sql),
 * against LOCAL Supabase only. Each test runs in one transaction that is rolled back.
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");

const lines = (out: string) => out.split("\n").filter((l) => l && !/^(BEGIN|ROLLBACK|SET|RESET|DO|UPDATE \d+|INSERT 0 \d+|DELETE \d+)$/.test(l));

type Kit = {
  secret: string;
  /** A new user; `meta` becomes their sign-up data, as an email sign-up sends it. */
  user: (id: string, meta?: Record<string, string>) => string;
  /** Act as that user for the statements that follow, until `reset role`. */
  as: (id: string) => string;
  /** An approved profile for that user, as approving a draft makes it. */
  approve: (id: string, p: { name: string; email?: string; phone?: string; facts?: string[] }) => string;
  claim: (id: string, cost?: number) => string;
};

function run(body: (k: Kit) => string): string[] {
  const secret = randomUUID() + randomUUID();
  const as = (id: string) => `set local role authenticated; set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}';`;
  const user = (id: string, meta: Record<string, string> = {}) => `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
    values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'u-${id}@example.test', '${JSON.stringify(meta)}', '{"provider":"email"}', now(), now());`;
  const approve: Kit["approve"] = (id, p) => {
    const data = { full_name: p.name, email: p.email ?? "", phone: p.phone ?? "", headline: "", location: "", skills: [], facts: (p.facts ?? []).map((text, i) => ({ id: `F${i + 1}`, kind: "achievement", text })) };
    return `insert into public.profile_versions (user_id, version, status, data) values ('${id}', 1, 'draft', '${JSON.stringify(data).replace(/'/g, "''")}');
      ${as(id)} select public.approve_profile_draft((select id from public.profile_versions where user_id = '${id}' and status = 'draft')) is not null; reset role;`;
  };
  const claim = (id: string, cost = 1) => `select coalesce(hosted_claim_run('${secret}', '${id}', ${cost})->>'reason', 'ok');`;
  const input = `\\set ON_ERROR_ROLLBACK on
    begin;
    insert into public.alert_cron_keys (key_hash) values (extensions.digest('${secret}', 'sha256'));
    delete from public.hosted_ai_days where day = current_date;
    update public.app_settings set hosted_ai_paused = false;
    ${body({ secret, user, as, approve, claim })}
    rollback;`;
  return lines(execFileSync("psql", [DB, "-At", "-q"], { stdio: ["pipe", "pipe", "pipe"], input }).toString());
}

/** Agree to Job Hunter's AI as that user, so claims are not refused for consent. */
const agree = (k: Kit, id: string) => `${k.as(id)} do $$ begin perform public.set_hosted_ai_agreed(true); end $$; reset role;`;
const runs = (id: string) => `select hosted_ai_used::float || '|' || hosted_ai_extra::float || '|' || hosted_ai_extra_spent::float from public.accounts where user_id = '${id}';`;

describe("top-up runs", () => {
  it("are used only after the month's runs, handed back to the right pot, and kept into the next month", () => {
    const a = randomUUID();
    const out = run((k) => `
      ${k.user(a)} ${agree(k, a)}
      ${[1, 2, 3, 4, 5].map(() => k.claim(a)).join("\n")}
      ${k.claim(a)}
      select public.grant_extra_runs('${a}', 2)::float;
      ${k.claim(a)}
      ${runs(a)}
      select hosted_release_run('${k.secret}', '${a}', date_trunc('month', now()), 1);
      ${runs(a)}
      ${k.claim(a)} ${k.claim(a)} ${k.claim(a)}
      update public.accounts set hosted_ai_period_start = date_trunc('month', now()) - interval '1 month', hosted_ai_extra = 1 where user_id = '${a}';
      ${k.claim(a)}
      ${runs(a)}
      select public.grant_extra_runs('${a}', 500)::float;`);
    expect(out).toEqual([
      "ok", "ok", "ok", "ok", "ok",
      "month", // five a month, none extra yet
      "2", // given
      "ok", "5|1|1", // the sixth came from top-up runs
      "t", "5|2|0", // and went back there
      "ok", "ok", "month",
      // A new month: its own runs first, top-up runs untouched.
      "ok", "1|1|0",
      "99", // at most 100 held
    ]);
  });

  it("cannot be given by the candidate", () => {
    const a = randomUUID();
    const out = run((k) => `
      ${k.user(a)}
      ${k.as(a)} update public.accounts set hosted_ai_extra = 50, insider_bonus_at = now() where user_id = '${a}'; reset role;
      select hosted_ai_extra::float || '|' || (insider_bonus_at is null) from public.accounts where user_id = '${a}';`);
    expect(out.at(-1)).toBe("0|true");
  });
});

describe("Job Hunter Insiders", () => {
  it("get their 10 once, the first time the month's runs run out, and keep nothing after leaving", () => {
    const a = randomUUID();
    const out = run((k) => `
      ${k.user(a)} ${agree(k, a)}
      ${k.as(a)} select public.join_insiders('12345', 'me@example.test'); reset role;
      ${k.as(a)} select public.join_insiders('+919876543210', 'Me@Example.test')->>'bonus_now'; reset role;
      ${k.as(a)} select whatsapp || '|' || contact_email from public.insiders; reset role;
      ${[1, 2, 3, 4, 5].map(() => k.claim(a)).join("\n")}
      ${runs(a)}
      ${k.claim(a)}
      ${runs(a)}
      select insider_bonus_at is not null from public.accounts where user_id = '${a}';
      ${k.as(a)} select public.leave_insiders(); reset role;
      select count(*) from public.insiders where user_id = '${a}';
      ${k.as(a)} select public.join_insiders('+919876543210', 'me@example.test')->>'bonus_now'; reset role;
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(() => k.claim(a)).join("\n")}`);
    expect(out).toEqual([
      // A bad number is refused (an error, on stderr), a good one joins, nothing given yet.
      "false", "+919876543210|me@example.test",
      "ok", "ok", "ok", "ok", "ok", "5|0|0",
      "ok", "5|9|1", // the 10 arrived and the sixth run came from them
      "t",
      "t", "0", // leaving deletes the row
      "false", // joining again gives nothing more
      "ok", "ok", "ok", "ok", "ok", "ok", "ok", "ok", "ok", "month",
    ]);
  });

  it("who join after running out get the 10 at once", () => {
    const a = randomUUID();
    const out = run((k) => `
      ${k.user(a)} ${agree(k, a)}
      ${[1, 2, 3, 4, 5].map(() => k.claim(a)).join("\n")}
      ${k.as(a)} select public.join_insiders('9876543210', 'me@example.test')->>'bonus_now'; reset role;
      ${runs(a)}`);
    // The number must be in international form: the app adds +91 before calling.
    expect(out.slice(5)).toEqual(["5|0|0"]);
    const b = randomUUID();
    const ok = run((k) => `
      ${k.user(b)} ${agree(k, b)}
      ${[1, 2, 3, 4, 5].map(() => k.claim(b)).join("\n")}
      ${k.as(b)} select public.join_insiders('+919876543210', 'me@example.test')->>'bonus_now'; reset role;
      ${runs(b)}`);
    expect(ok.slice(5)).toEqual(["true", "5|10|0"]);
  });

  it("are read only by themselves, and listed only to admins", () => {
    const a = randomUUID(), b = randomUUID(), boss = randomUUID();
    const out = run((k) => `
      ${k.user(a)} ${k.user(b)} ${k.user(boss)}
      insert into public.app_admins (user_id) values ('${boss}');
      ${k.as(a)} select public.join_insiders('+919876543210', 'a@example.test') is not null; reset role;
      ${k.as(b)} select count(*) from public.insiders; reset role;
      ${k.as(b)} select public.admin_list_insiders(); reset role;
      ${k.as(boss)} select (select count(*) from jsonb_array_elements(public.admin_list_insiders()) e where e->>'whatsapp' = '+919876543210' and e->>'user_id' = '${a}'); reset role;`);
    expect(out).toEqual(["t", "0", "1"]);
  });
});

describe("friend invites", () => {
  const facts = ["Grew monthly revenue from 2 crore to 9 crore in 18 months", "Led a team of 12 product managers across three markets", "Launched UPI payments for 4 million merchants"];

  it("pay 5 runs to each side when the friend approves a different profile", () => {
    const inviter = randomUUID(), friend = randomUUID();
    const out = run((k) => `
      ${k.user(inviter)}
      ${k.approve(inviter, { name: "Asha Rao", email: "asha@example.test", phone: "+91 98765 43210", facts })}
      ${k.as(inviter)} select public.my_referral_code() ~ '^[a-z0-9]{8}$'; reset role;
      ${k.user(friend)}
      select public.referral_link_for('${friend}', (select referral_code from public.accounts where user_id = '${inviter}'));
      select status from public.referrals where user_id = '${friend}';
      ${k.as(inviter)} select public.my_referrals()->>'waiting'; reset role;
      ${k.approve(friend, { name: "Vikram Shah", email: "vikram@example.test", phone: "9123456789", facts: ["Ran warehouse operations for 30 sites"] })}
      select status from public.referrals where user_id = '${friend}';
      select string_agg(hosted_ai_extra::float::text, ',' order by user_id = '${inviter}' desc) from public.accounts where user_id in ('${inviter}', '${friend}');
      ${k.as(inviter)} select public.my_referrals()->>'paid'; reset role;`);
    expect(out).toEqual(["t", "t", "t", "waiting", "1", "t", "paid", "5,5", "1"]);
  });

  it("come from an email sign-up's data, only for new accounts, never from one's own code", () => {
    const inviter = randomUUID(), friend = randomUUID(), old = randomUUID();
    const out = run((k) => `
      ${k.user(inviter)}
      ${k.as(inviter)} select public.my_referral_code() is not null; reset role;
      select referral_code from public.accounts where user_id = '${inviter}' \\gset
      insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
        values ('${friend}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'f-${friend}@example.test',
          jsonb_build_object('referral_code', upper(:'referral_code')), '{"provider":"email"}', now(), now());
      select status from public.referrals where user_id = '${friend}' and referrer_id = '${inviter}';
      select public.referral_link_for('${friend}', :'referral_code');
      select public.referral_link_for('${inviter}', :'referral_code');
      ${k.user(old)}
      update auth.users set created_at = now() - interval '2 days' where id = '${old}';
      ${k.as(old)} select public.claim_referral(:'referral_code'); reset role;`);
    expect(out).toEqual(["t", "waiting", "f", "f", "f"]);
  });

  it("are refused for the same email or phone, held for the same name or CV lines, and decided on /admin", () => {
    const inviter = randomUUID(), sameMail = randomUUID(), sameName = randomUUID(), sameFacts = randomUUID(), boss = randomUUID();
    const link = (f: string) => `select public.referral_link_for('${f}', (select referral_code from public.accounts where user_id = '${inviter}')) is not null;`;
    const status = (f: string) => `select status || ':' || coalesce(reason, '-') from public.referrals where user_id = '${f}';`;
    const out = run((k) => `
      ${k.user(inviter)} ${k.user(boss)}
      insert into public.app_admins (user_id) values ('${boss}');
      ${k.approve(inviter, { name: "Asha Rao", email: "asha@example.test", phone: "+91 98765 43210", facts })}
      ${k.as(inviter)} select public.my_referral_code() is not null; reset role;
      ${k.user(sameMail)} ${link(sameMail)} ${k.approve(sameMail, { name: "A. R.", email: "ASHA@example.test" })} ${status(sameMail)}
      ${k.user(sameName)} ${link(sameName)} ${k.approve(sameName, { name: "asha  rao", phone: "011-2345-6789" })} ${status(sameName)}
      ${k.user(sameFacts)} ${link(sameFacts)} ${k.approve(sameFacts, { name: "Someone Else", facts: [facts[0], facts[1], "A different line about cricket coaching"] })} ${status(sameFacts)}
      ${k.as(inviter)} select public.admin_decide_referral('${sameName}', true); reset role;
      ${k.as(boss)} select public.admin_decide_referral('${sameName}', true); reset role;
      ${k.as(boss)} select public.admin_decide_referral('${sameFacts}', false); reset role;
      ${k.as(boss)} select public.admin_decide_referral('${sameMail}', true); reset role;
      select string_agg(action, ',' order by at) from public.admin_log where admin_id = '${boss}';
      select hosted_ai_extra::float from public.accounts where user_id = '${inviter}';`);
    expect(out).toEqual([
      "t", "t",
      "t", "t", "refused:same_contact",
      "t", "t", "held:same_name",
      "t", "t", "held:same_facts",
      // The candidate cannot decide (error); the admin pays one and refuses one; a refused one cannot be paid.
      "paid", "refused",
      "referral_paid,referral_refused",
      "5",
    ]);
  });

  it("stop paying after 5 friends", () => {
    const inviter = randomUUID();
    const friends = Array.from({ length: 6 }, () => randomUUID());
    const out = run((k) => `
      ${k.user(inviter)}
      ${k.as(inviter)} select public.my_referral_code() is not null; reset role;
      ${friends.map((f, i) => `${k.user(f)}
        select public.referral_link_for('${f}', (select referral_code from public.accounts where user_id = '${inviter}')) is not null;
        ${k.approve(f, { name: `Friend ${"abcdef"[i]} Kumar${i}`, email: `f${i}@example.test` })}`).join("\n")}
      select count(*) filter (where status = 'paid') || '|' || count(*) filter (where status = 'capped') from public.referrals where referrer_id = '${inviter}';
      select hosted_ai_extra::float from public.accounts where user_id = '${inviter}';
      ${k.as(inviter)} select public.my_referrals()->>'paid'; reset role;`);
    expect(out.slice(-3)).toEqual(["5|1", "25", "5"]);
  });

  it("show the inviter counts only, and the friend only their own row", () => {
    const inviter = randomUUID(), friend = randomUUID(), other = randomUUID();
    const out = run((k) => `
      ${k.user(inviter)} ${k.user(friend)} ${k.user(other)}
      ${k.as(inviter)} select public.my_referral_code() is not null; reset role;
      select public.referral_link_for('${friend}', (select referral_code from public.accounts where user_id = '${inviter}')) is not null;
      ${k.as(inviter)} select count(*) from public.referrals; reset role;
      ${k.as(friend)} select count(*) from public.referrals; reset role;
      ${k.as(other)} select count(*) from public.referrals; reset role;
      ${k.as(friend)} insert into public.referrals (user_id, referrer_id) values ('${other}', '${friend}'); reset role;
      select count(*) from public.referrals where referrer_id = '${friend}';`);
    expect(out).toEqual(["t", "t", "0", "1", "0", "0"]);
  });
});
