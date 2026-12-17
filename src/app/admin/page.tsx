import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { runAction } from "@/lib/action";
import { cvBuildLine, describeLog, runsUsed, type LogRow } from "@/lib/admin-log";
import { missingDbChanges } from "@/lib/admin-health";
import { engineOptions, parseEngineChoice } from "@/lib/admin-engine";
import { hostedEngineName, hostedKeyFor, hostedKeysSet, HOSTED_KEY_ENV, readEngine } from "@/lib/ai/hosted";
import { engineTestMessage, testHostedEngine } from "@/lib/services/hosted-test";
import { adjustedMessage, MAX_CV, MAX_RUNS, parseAmount, type Adjusted } from "@/lib/admin-credits";
import { requireUser } from "@/lib/auth";
import { UserError } from "@/lib/services/types";
import { hostedLimits } from "@/lib/services/hunt";
import { tidyRole } from "@/lib/preference-values";
import { splitBank, SUGGEST_AT, type BankRow } from "@/lib/services/role-bank";
import { binAccount, daysLeft, dueForPurge, purgeAccount, restoreAccount, type BinRow } from "@/lib/services/admin-bin";

export const metadata = { title: "Admin · Job Hunter" };

type Row = {
  user_id: string; email: string | null; name: string | null; provider: string | null; join_source: string | null;
  created_at: string; last_sign_in_at: string | null; runs_used: number; bonus: number; cv_used: number; cv_bonus: number;
};
type Summary = { accounts: number; with_credits: number; sources: Record<string, number>; calls_today: number; calls_month: number; paused: boolean; binned?: number };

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
  await adjustCredits(formData, { runs: delta, cv: 0 });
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
  await adjustCredits(formData, { runs: 0, cv: delta });
}

async function otherAmountAction(formData: FormData) {
  "use server";
  const runs = parseAmount(formData.get("runs"), MAX_RUNS);
  const cv = parseAmount(formData.get("cv"), MAX_CV);
  await adjustCredits(formData, runs === null || cv === null ? null : { runs, cv });
}

/** Give or take back credits; the message says what was actually given, which a limit can make less. */
async function adjustCredits(formData: FormData, asked: { runs: number; cv: number } | null) {
  const { supabase } = await requireAdmin();
  const user = formData.get("user");
  const q = String(formData.get("q") ?? "").slice(0, 100);
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  const note = String(formData.get("note") ?? "").trim().slice(0, 200) || null;
  let got: Adjusted | null = null;
  await runAction(backTo(q), () => adjustedMessage(who, asked!, got!), async () => {
    if (!isId(user)) throw new Error("bad user id");
    if (!asked) throw new UserError(`Use whole numbers: runs from -${MAX_RUNS} to ${MAX_RUNS}, CV builds from -${MAX_CV} to ${MAX_CV}. A minus takes back.`);
    if (asked.runs === 0 && asked.cv === 0) throw new UserError("Enter a number of runs or CV builds to give or take back.");
    const { data, error } = await supabase.rpc("admin_adjust_credits", { p_user: user, p_runs: asked.runs, p_cv: asked.cv, p_note: note });
    if (error) {
      if (/being deleted/.test(error.message)) throw new UserError("That account is being deleted, so its credits cannot change.");
      throw new Error(error.message);
    }
    got = data as Adjusted;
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

async function binAction(formData: FormData) {
  "use server";
  const a = await requireAdmin();
  const user = formData.get("user");
  const q = String(formData.get("q") ?? "").slice(0, 100);
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200) || null;
  await runAction(backTo(q), `Moved ${who} to the bin. They cannot sign in, and their account is deleted in 30 days unless you restore it.`, async () => {
    if (!isId(user)) throw new Error("bad user id");
    await binAccount(a, user, reason);
  });
}

async function restoreAction(formData: FormData) {
  "use server";
  const a = await requireAdmin();
  const user = formData.get("user");
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  await runAction("/admin", `Restored ${who}. They can sign in again.`, async () => {
    if (!isId(user)) throw new Error("bad user id");
    await restoreAccount(a, user);
  });
}

async function purgeAction(formData: FormData) {
  "use server";
  const a = await requireAdmin();
  const user = formData.get("user");
  const confirm = String(formData.get("confirm") ?? "").slice(0, 320);
  await runAction("/admin", "Deleted that account for good, with its CV files.", async () => {
    if (!isId(user)) throw new Error("bad user id");
    if (!confirm.trim()) throw new UserError("Type their email to delete them.");
    await purgeAccount(a, user, confirm);
  });
}

async function emptyBinAction(formData: FormData) {
  "use server";
  const a = await requireAdmin();
  const typed = String(formData.get("confirm") ?? "").trim().toLowerCase();
  let n = 0;
  await runAction("/admin", () => `Emptied the bin: deleted ${n} ${n === 1 ? "account" : "accounts"} for good.`, async () => {
    if (typed !== "empty bin") throw new UserError("Type empty bin to delete everyone in the bin.");
    const { data, error } = await a.supabase.rpc("admin_list_bin");
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as BinRow[]) {
      await purgeAccount(a, r.user_id, "empty bin");
      n++;
    }
  });
}

/** Delete binned accounts whose 30 days are up, a few each time /admin opens. Failures stay in the bin for next time. */
async function purgeDue(a: Awaited<ReturnType<typeof requireAdmin>>, rows: BinRow[]) {
  let done = 0, failed = 0;
  for (const r of dueForPurge(rows).slice(0, 5)) {
    try { await purgeAccount(a, r.user_id, null); done++; }
    catch (e) { failed++; console.error("admin bin: purge failed", e instanceof Error ? e.message : "unknown"); }
  }
  return { done, failed };
}

/** The provider and model chosen under "Change AI…", with its key set; else a message saying why not. */
function chosenEngine(formData: FormData) {
  const engine = parseEngineChoice(formData.get("engine"), formData.get("openrouter_model"));
  if (!engine) throw new UserError("Choose a provider and model from the list. An OpenRouter model id looks like google/gemini-3.5-flash-lite.");
  if (!hostedKeyFor(engine.provider)) throw new UserError(`There is no key for ${hostedEngineName(engine)}. Add ${HOSTED_KEY_ENV[engine.provider]} in Vercel and redeploy first.`);
  return engine;
}

async function testEngineAction(formData: FormData) {
  "use server";
  await requireAdmin();
  let text = "";
  await runAction("/admin", () => text, async () => {
    const engine = chosenEngine(formData);
    const msg = engineTestMessage(hostedEngineName(engine), await testHostedEngine(engine));
    if (!msg.ok) throw new UserError(msg.text);
    text = msg.text;
  });
}

async function switchEngineAction(formData: FormData) {
  "use server";
  const { supabase } = await requireAdmin();
  let name = "";
  await runAction("/admin", () => `Job Hunter's AI now runs on ${name}. Anyone who has not agreed to this company is asked before their next draft.`, async () => {
    const engine = chosenEngine(formData);
    name = hostedEngineName(engine);
    const { error } = await supabase.rpc("admin_set_hosted_engine", { p_provider: engine.provider, p_model: engine.model });
    if (error) throw /already in use/.test(error.message) ? new UserError(`Job Hunter's AI already runs on ${name}.`) : new Error(error.message);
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
  const me = await requireAdmin();
  const { supabase } = me;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  // Accounts whose 30 days in the bin are up are deleted first, so the lists below are current.
  const firstBin = await supabase.rpc("admin_list_bin");
  const purged = firstBin.error ? { done: 0, failed: 0 } : await purgeDue(me, (firstBin.data ?? []) as BinRow[]);
  const [{ data: rows, error }, { data: summary, error: summaryError }, { data: logRows, error: logError }, { data: bankRows, error: bankError }, { data: binRows, error: binError }, { data: engineRow, error: engineError }] = await Promise.all([
    supabase.rpc("admin_list_accounts", { p_search: q || null }),
    supabase.rpc("admin_summary"),
    supabase.rpc("admin_list_log", { p_limit: 30 }),
    supabase.rpc("admin_list_role_titles"),
    supabase.rpc("admin_list_bin"),
    supabase.rpc("hosted_engine"),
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
    bin: { error: binError },
    engine: { error: engineError },
  });
  const engine = readEngine(engineRow);
  const keys = hostedKeysSet();
  const options = engineOptions(keys);
  if (missing.length) console.error("admin: database is behind the code", { summaryError, logError, bankError, binError, engineError, missing });
  const bin = (binRows ?? []) as BinRow[];

  return (
    <section className="max-w-3xl space-y-5">
      <div>
        <h1>Admin</h1>
        <p className="hint mt-1">
          {s.accounts} accounts · {s.with_credits} with beta credits{s.binned ? ` · ${s.binned} in the bin` : ""} · Job Hunter&apos;s AI today {s.calls_today} of 100 calls, this month {s.calls_month} of 1,500.
        </p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />
      {missing.length > 0 && (
        <div className="notice notice-warn space-y-1" role="alert">
          <p className="font-medium">The database is missing a change this page needs.</p>
          <p>Not shown correctly: {missing.join("; ")}. Run the newest migrations on production in the Supabase SQL editor, then reload this page.</p>
        </div>
      )}

      {purged.done > 0 && (
        <p className="notice notice-ok" role="status">Deleted {purged.done} binned {purged.done === 1 ? "account" : "accounts"} whose 30 days were up.</p>
      )}
      {purged.failed > 0 && (
        <p className="notice notice-warn" role="alert">Could not finish deleting {purged.failed} binned {purged.failed === 1 ? "account" : "accounts"}. They stay in the bin and are tried again next time you open this page.</p>
      )}

      <div className={`card flex flex-wrap items-center gap-3 ${s.paused ? "notice" : ""}`}>
        <div className="min-w-0 flex-1 space-y-0.5">
          <h2 className="text-base">{s.paused ? "Job Hunter's AI is paused" : "Job Hunter's AI is on"}</h2>
          {engine && <p className="text-sm">Runs on {hostedEngineName(engine)}{keys[engine.provider] ? "" : " · its key is not set, so it is off"}</p>}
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
        {engine && (
          <details className="basis-full text-sm">
            <summary className="link cursor-pointer w-fit">Change AI…</summary>
            <div className="mt-2 space-y-1">
              <p className="font-medium">Before you try another provider</p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>Set a spending limit in that provider&apos;s console.</li>
                <li>On OpenRouter, also turn off &ldquo;allow providers that train on data&rdquo;. The privacy notice promises it.</li>
                <li>Add its key in Vercel ({Object.values(HOSTED_KEY_ENV).filter((k) => k !== HOSTED_KEY_ENV.gemini).join(", ")}) and redeploy.</li>
                <li>Come back here: press Test first, then Switch.</li>
              </ol>
            </div>
            <form className="mt-2 grid gap-2">
              <label htmlFor="engine" className="hint">Provider and model</label>
              <select id="engine" name="engine" defaultValue={`${engine.provider} ${options.some((o) => o.provider === engine.provider && o.model === engine.model) ? engine.model : options.find((o) => o.provider === engine.provider)?.model}`} className="input min-h-11">
                {options.map((o) => <option key={o.value} value={o.value} disabled={!o.keySet}>{o.label}</option>)}
              </select>
              <label htmlFor="openrouter_model" className="hint">Another OpenRouter model (optional, used only with OpenRouter)</label>
              <input id="openrouter_model" name="openrouter_model" maxLength={120} placeholder="For example google/gemini-3.5-flash-lite"
                defaultValue={engine.provider === "openrouter" ? engine.model : ""} className="input min-h-11" spellCheck={false} autoComplete="off" />
              <span className="flex flex-wrap gap-2">
                <SubmitButton formAction={testEngineAction} className="btn">Test</SubmitButton>
                <SubmitButton formAction={switchEngineAction} className="btn btn-primary">Switch</SubmitButton>
              </span>
              <p className="hint">
                Test drafts one made-up application on that model and checks it, for one paid call. Switch moves everyone at once; anyone who
                has not agreed to that company is asked before their next draft.
              </p>
            </form>
          </details>
        )}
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

      <details className="card">
        <summary className="cursor-pointer font-medium">
          Bin<span className="hint font-normal"> · {bin.length} {bin.length === 1 ? "account" : "accounts"} · each is deleted 30 days after it was binned</span>
        </summary>
        <p className="hint mt-2">People in the bin cannot sign in, and nothing of theirs can change. Restore gives everything back. Deleting removes their account, profile and CV files for good.</p>
        {bin.length === 0 ? (
          <p className="hint mt-2">The bin is empty.</p>
        ) : (
          <>
            <ul className="mt-3 space-y-3">
              {bin.map((r) => {
                const who = r.name ?? r.email ?? "this person";
                const left = daysLeft(r.purge_after);
                return (
                  <li key={r.user_id} className="rounded-md border border-border p-3 space-y-2">
                    <div className="space-y-0.5">
                      <p className="font-medium break-words">{r.name ?? r.email ?? "No email"}</p>
                      {r.name && <p className="text-sm break-all">{r.email}</p>}
                      <p className="hint">
                        {r.reason ? `"${r.reason}" · ` : ""}binned {when(r.binned_at)}{r.binned_by_email ? ` by ${r.binned_by_email}` : ""} · {r.purging_at ? "deletion started, not finished" : left === 0 ? "deleted next time this page opens" : `deleted in ${left} ${left === 1 ? "day" : "days"}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-start gap-2">
                      {!r.purging_at && (
                        <form>
                          <input type="hidden" name="user" value={r.user_id} />
                          <input type="hidden" name="who" value={who} />
                          <SubmitButton formAction={restoreAction} className="btn">Restore</SubmitButton>
                        </form>
                      )}
                      <details>
                        <summary className="btn cursor-pointer">Delete now…</summary>
                        <form className="mt-2 grid gap-2">
                          <input type="hidden" name="user" value={r.user_id} />
                          <label htmlFor={`c-${r.user_id}`} className="hint">Type {r.email ?? "their email"} to delete this account, its profile and CV files for good. This cannot be undone.</label>
                          <input id={`c-${r.user_id}`} name="confirm" type="email" autoComplete="off" required className="input min-h-11" />
                          <SubmitButton formAction={purgeAction} className="btn btn-danger justify-self-start">Delete for good</SubmitButton>
                        </form>
                      </details>
                    </div>
                  </li>
                );
              })}
            </ul>
            <form className="mt-4 grid gap-2 border-t border-border pt-3">
              <label htmlFor="empty-bin" className="hint">To delete everyone in the bin for good, type <strong>empty bin</strong>. This cannot be undone.</label>
              <span className="flex flex-wrap gap-2">
                <input id="empty-bin" name="confirm" autoComplete="off" required className="input min-h-11 min-w-0 flex-1" />
                <SubmitButton formAction={emptyBinAction} className="btn btn-danger">Empty bin</SubmitButton>
              </span>
            </form>
          </>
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
                <details className="basis-full text-sm">
                  <summary className="link cursor-pointer w-fit">Other amount…</summary>
                  <form className="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="user" value={r.user_id} />
                    <input type="hidden" name="who" value={who} />
                    <input type="hidden" name="q" value={q} />
                    <span className="grid gap-1">
                      <label htmlFor={`runs-${r.user_id}`} className="hint">Runs</label>
                      <input id={`runs-${r.user_id}`} name="runs" type="number" inputMode="numeric" step={1} min={-MAX_RUNS} max={MAX_RUNS} defaultValue={0} className="input min-h-11 w-24" />
                    </span>
                    <span className="grid gap-1">
                      <label htmlFor={`cv-${r.user_id}`} className="hint">CV builds</label>
                      <input id={`cv-${r.user_id}`} name="cv" type="number" inputMode="numeric" step={1} min={-MAX_CV} max={MAX_CV} defaultValue={0} className="input min-h-11 w-24" />
                    </span>
                    <span className="grid min-w-0 flex-1 gap-1">
                      <label htmlFor={`note-${r.user_id}`} className="hint">Note (optional)</label>
                      <input id={`note-${r.user_id}`} name="note" maxLength={200} placeholder="For example: WhatsApp group A" className="input min-h-11" />
                    </span>
                    <SubmitButton formAction={otherAmountAction} className="btn btn-primary">Apply</SubmitButton>
                  </form>
                  <p className="hint mt-1">A minus number takes back. A person holds 0 to {MAX_RUNS} extra runs a month and 0 to {MAX_CV} extra CV builds.</p>
                </details>
                {r.user_id !== me.user.id && (
                  <details className="basis-full text-sm">
                    <summary className="link cursor-pointer w-fit">Remove…</summary>
                    <form className="mt-2 flex flex-wrap items-center gap-2">
                      <input type="hidden" name="user" value={r.user_id} />
                      <input type="hidden" name="who" value={who} />
                      <input type="hidden" name="q" value={q} />
                      <label htmlFor={`r-${r.user_id}`} className="sr-only">Reason for {who}</label>
                      <input id={`r-${r.user_id}`} name="reason" maxLength={200} placeholder="Reason, for example spam or duplicate (optional)" className="input min-h-11 min-w-0 flex-1" />
                      <SubmitButton formAction={binAction} className="btn btn-danger">Move to bin</SubmitButton>
                    </form>
                    <p className="hint mt-1">They cannot sign in from then on. You can restore them for 30 days; after that the account is deleted.</p>
                  </details>
                )}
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
