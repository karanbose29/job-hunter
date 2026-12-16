import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { runAction } from "@/lib/action";
import { cvBuildLine, describeLog, runsUsed, type LogRow } from "@/lib/admin-log";
import { missingDbChanges } from "@/lib/admin-health";
import { requireUser } from "@/lib/auth";
import { UserError } from "@/lib/services/types";
import { hostedLimits } from "@/lib/services/hunt";
import { tidyRole } from "@/lib/preference-values";
import { splitBank, SUGGEST_AT, type BankRow } from "@/lib/services/role-bank";

export const metadata = { title: "Admin · Job Hunter" };

type Row = {
  user_id: string; email: string | null; name: string | null; provider: string | null; join_source: string | null;
  created_at: string; last_sign_in_at: string | null; runs_used: number; bonus: number; cv_used: number; cv_bonus: number;
};
type Summary = { accounts: number; with_credits: number; sources: Record<string, number>; calls_today: number; calls_month: number; paused: boolean };

const PROVIDER: Record<string, string> = { email: "Email", google: "Google", linkedin_oidc: "LinkedIn" };
const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const whenTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const backTo = (q: string) => `/admin${q ? `?q=${encodeURIComponent(q)}` : ""}`;
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

/** Admins only (public.app_admins); anyone else gets a plain "not found". Every database function checks again. */
async function requireAdmin() {
  const ctx = await requireUser();
  const { data } = await ctx.supabase.rpc("is_admin");
  if (data !== true) notFound();
  return ctx;
}

// Two actions, not one button value: React replaces the name of a button that runs a server action.
async function giveAction(formData: FormData) {
  "use server";
  await changeBonus(formData, 5);
}

async function takeAction(formData: FormData) {
  "use server";
  await changeBonus(formData, -5);
}

async function changeBonus(formData: FormData, delta: 5 | -5) {
  const { supabase } = await requireAdmin();
  const user = formData.get("user");
  const q = String(formData.get("q") ?? "").slice(0, 100);
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  let bonus = 0;
  await runAction(backTo(q), () =>
    `${delta > 0 ? "Gave" : "Took back"} 5 runs ${delta > 0 ? "to" : "from"} ${who}: ${hostedLimits(bonus).runs} a month now.`, async () => {
    if (!isId(user)) throw new Error("bad user id");
    const { data, error } = await supabase.rpc("admin_change_bonus", { p_user: user, p_delta: delta });
    if (error) throw new Error(error.message);
    bonus = data as number;
  });
}

async function giveCvAction(formData: FormData) {
  "use server";
  await changeCvBonus(formData, 1);
}

async function takeCvAction(formData: FormData) {
  "use server";
  await changeCvBonus(formData, -1);
}

async function changeCvBonus(formData: FormData, delta: 1 | -1) {
  const { supabase } = await requireAdmin();
  const user = formData.get("user");
  const q = String(formData.get("q") ?? "").slice(0, 100);
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  let bonus = 0;
  await runAction(backTo(q), () => {
    const total = 1 + bonus;
    return `${delta > 0 ? "Gave" : "Took back"} 1 free CV build ${delta > 0 ? "to" : "from"} ${who}: ${total} in all now.`;
  }, async () => {
    if (!isId(user)) throw new Error("bad user id");
    const { data, error } = await supabase.rpc("admin_change_cv_bonus", { p_user: user, p_delta: delta });
    if (error) throw new Error(error.message);
    bonus = data as number;
  });
}

async function pauseAction() {
  "use server";
  await setPaused(true);
}

async function resumeAction() {
  "use server";
  await setPaused(false);
}

async function setPaused(paused: boolean) {
  const { supabase } = await requireAdmin();
  await runAction("/admin", paused ? "Job Hunter's AI is paused for everyone." : "Job Hunter's AI is on again.", async () => {
    const { error } = await supabase.rpc("admin_set_ai_paused", { p_paused: paused });
    if (error) throw new Error(error.message);
  });
}

async function approveTitleAction(formData: FormData) {
  "use server";
  await reviewTitle(formData, true);
}

async function rejectTitleAction(formData: FormData) {
  "use server";
  await reviewTitle(formData, false);
}

async function reviewTitle(formData: FormData, approve: boolean) {
  const { supabase } = await requireAdmin();
  const key = String(formData.get("key") ?? "").slice(0, 200);
  const name = tidyRole(String(formData.get("title") ?? "").replace(/,/g, " ").slice(0, 80));
  await runAction("/admin", approve ? `Added "${name}" to everyone's role list.` : "Rejected that title. No one else will see it.", async () => {
    if (!key) throw new Error("no title key");
    if (approve && !/\p{L}/u.test(name)) throw new UserError("Give the title at least one letter.");
    const { error } = await supabase.rpc("admin_review_role_title", { p_key: key, p_approve: approve, p_title: approve ? name : null });
    if (error) throw new Error(error.message);
  });
}

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const sp = await searchParams;
  const { supabase } = await requireAdmin();
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const [{ data: rows, error }, { data: summary, error: summaryError }, { data: logRows, error: logError }, { data: bankRows, error: bankError }] = await Promise.all([
    supabase.rpc("admin_list_accounts", { p_search: q || null }),
    supabase.rpc("admin_summary"),
    supabase.rpc("admin_list_log", { p_limit: 30 }),
    supabase.rpc("admin_list_role_titles"),
  ]);
  if (error) throw new Error(error.message);
  const list = (rows ?? []) as Row[];
  const s = (summary ?? { accounts: 0, with_credits: 0, sources: {}, calls_today: 0, calls_month: 0, paused: false }) as Summary;
  const sources = Object.entries(s.sources).sort((a, b) => b[1] - a[1]);
  const log = (logRows ?? []) as LogRow[];
  const bank = splitBank((bankRows ?? []) as BankRow[]);
  const missing = missingDbChanges({
    accounts: { error, first: (rows?.[0] ?? null) as Record<string, unknown> | null },
    summary: { error: summaryError, data: summary },
    log: { error: logError },
    bank: { error: bankError },
  });
  if (missing.length) console.error("admin: database is behind the code", { summaryError, logError, bankError, missing });

  return (
    <section className="max-w-3xl space-y-5">
      <div>
        <h1>Admin</h1>
        <p className="hint mt-1">
          {s.accounts} accounts · {s.with_credits} with beta credits · Job Hunter&apos;s AI today {s.calls_today} of 100 calls, this month {s.calls_month} of 1,500.
        </p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {missing.length > 0 && (
        <div className="notice notice-warn space-y-1" role="alert">
          <p className="font-medium">The database is missing a change this page needs.</p>
          <p>Not shown correctly: {missing.join("; ")}. Run the newest migrations on production in the Supabase SQL editor, then reload this page.</p>
        </div>
      )}

      <div className={`card flex flex-wrap items-center gap-3 ${s.paused ? "notice" : ""}`}>
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 className="text-base">{s.paused ? "Job Hunter's AI is paused" : "Job Hunter's AI is on"}</h2>
          <p className="hint">
            {s.paused
              ? "No one can prepare an application or build a free CV on it. Their own AI keys and AI apps still work."
              : "Pausing stops every new Prepare run and free CV build on it at once, for everyone. Their own AI keys and AI apps keep working."}
          </p>
        </div>
        <form>
          {s.paused
            ? <SubmitButton formAction={resumeAction} className="btn btn-primary">Turn it back on</SubmitButton>
            : <SubmitButton formAction={pauseAction} className="btn">Pause it</SubmitButton>}
        </form>
      </div>

      <details className="card">
        <summary className="cursor-pointer font-medium">Recent changes{log.length > 0 && <span className="hint font-normal"> · latest {log.length}</span>}</summary>
        {log.length === 0 ? (
          <p className="hint mt-2">Nothing changed yet.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {log.map((r, i) => (
              <li key={`${r.at}-${i}`} className="flex flex-wrap gap-x-2">
                <span className="hint tabular-nums">{whenTime(r.at)}</span>
                <span className="break-words">{describeLog(r)}</span>
                {r.admin_email && <span className="hint break-all">by {r.admin_email}</span>}
              </li>
            ))}
          </ul>
        )}
      </details>

      <details className="card" open={bank.pending.some((r) => r.uses >= SUGGEST_AT)}>
        <summary className="cursor-pointer font-medium">
          Role titles to review{bank.pending.length > 0 && <span className="hint font-normal"> · {bank.pending.length} waiting</span>}
        </summary>
        <p className="hint mt-2">Titles candidates use that are not on the role list, with how many used each. Who used them is not kept. Approve one, under a better name if needed, to offer it to everyone; reject typos, jokes and anything that names a person.</p>
        {bank.pending.length === 0 ? (
          <p className="hint mt-2">Nothing waiting.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {bank.pending.slice(0, 50).map((r) => (
              <li key={r.key}>
                <form className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="key" value={r.key} />
                  <label htmlFor={`t-${r.key}`} className="sr-only">Title for {r.title}</label>
                  <input id={`t-${r.key}`} name="title" defaultValue={r.title} maxLength={80} className="input min-h-11 min-w-0 flex-1" />
                  <span className={`tag ${r.uses >= SUGGEST_AT ? "tag-ok" : ""}`}>{r.uses} {r.uses === 1 ? "candidate" : "candidates"}</span>
                  <SubmitButton formAction={approveTitleAction} className="btn btn-primary">Approve</SubmitButton>
                  <SubmitButton formAction={rejectTitleAction} className="btn">Reject</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
        {bank.pending.length > 50 && <p className="hint mt-2">Showing the 50 most used.</p>}
        {bank.approved.length > 0 && (
          <div className="mt-4 space-y-2">
            <h3 className="text-sm font-medium">On everyone&apos;s list ({bank.approved.length})</h3>
            <ul className="flex flex-wrap gap-2 text-sm">
              {bank.approved.map((r) => (
                <li key={r.key}>
                  <form className="flex items-center gap-1 rounded-md border border-border pl-2">
                    <input type="hidden" name="key" value={r.key} />
                    <span>{r.approved_title}</span>
                    <SubmitButton formAction={rejectTitleAction} className="btn">Remove</SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}
      </details>

      {sources.length > 0 && (
        <div className="card">
          <h2 className="text-base">Group links</h2>
          <p className="hint">Accounts that signed up from each /join link.</p>
          <ul className="mt-2 flex flex-wrap gap-2 text-sm">
            {sources.map(([src, n]) => <li key={src} className="rounded-md border border-border px-2 py-1">{src} · {n}</li>)}
          </ul>
        </div>
      )}

      <form className="flex gap-2" role="search">
        <label htmlFor="q" className="sr-only">Search by email or name</label>
        <input id="q" name="q" defaultValue={q} placeholder="Search by email or name" className="input min-h-11 flex-1" />
        <button className="btn">Search</button>
        {q && <Link href="/admin" className="btn">Clear</Link>}
      </form>

      {list.length === 0 ? (
        <p className="card">{q ? "No account matches that." : "No accounts yet."}</p>
      ) : (
        <ul className="space-y-2">
          {list.map((r) => {
            const who = r.name ?? r.email ?? "this person";
            const limits = hostedLimits(r.bonus);
            const cv = cvBuildLine(r.cv_used, r.cv_bonus);
            return (
              <li key={r.user_id} className="card flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-medium break-words">{r.name ?? r.email ?? "No email"}</p>
                  {r.name && <p className="text-sm break-all">{r.email}</p>}
                  <p className="hint">
                    {PROVIDER[r.provider ?? ""] ?? r.provider ?? "Unknown"} · {r.join_source ? `from ${r.join_source}` : "no group link"} · joined {when(r.created_at)}
                    {r.last_sign_in_at && ` · last signed in ${when(r.last_sign_in_at)}`}
                  </p>
                  <p className="text-sm">
                    Prepare: {runsUsed(r.runs_used)} of {limits.runs} this month
                    {r.bonus > 0 && <span className="hint"> (5 + {r.bonus} beta credits)</span>}
                  </p>
                  <p className="text-sm">
                    Free CV builds: {cv.text}
                    {cv.bonus > 0 && <span className="hint"> (1 + {cv.bonus} extra)</span>}
                  </p>
                </div>
                <form className="flex flex-col gap-2">
                  <input type="hidden" name="user" value={r.user_id} />
                  <input type="hidden" name="who" value={who} />
                  <input type="hidden" name="q" value={q} />
                  <span className="flex gap-2">
                    <SubmitButton formAction={giveAction} className="btn btn-primary">+5 runs</SubmitButton>
                    {r.bonus > 0 && <SubmitButton formAction={takeAction} className="btn">−5</SubmitButton>}
                  </span>
                  <span className="flex gap-2">
                    <SubmitButton formAction={giveCvAction} className="btn">+1 CV build</SubmitButton>
                    {cv.bonus > 0 && <SubmitButton formAction={takeCvAction} className="btn">−1</SubmitButton>}
                  </span>
                </form>
              </li>
            );
          })}
        </ul>
      )}
      {list.length === 200 && <p className="hint">Showing the newest 200. Search to find someone else.</p>}
      <p className="hint">Beta credits raise that person&apos;s monthly allowance on Job Hunter&apos;s AI, and extra CV builds their free builds, until you take them back. The shared limits above still apply to everyone. Every change is logged.</p>

    </section>
  );
}
