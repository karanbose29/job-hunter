import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { runAction } from "@/lib/action";
import { requireUser } from "@/lib/auth";
import { hostedLimits } from "@/lib/services/hunt";

export const metadata = { title: "Admin · Job Hunter" };

type Row = {
  user_id: string; email: string | null; name: string | null; provider: string | null; join_source: string | null;
  created_at: string; last_sign_in_at: string | null; runs_used: number; bonus: number;
};
type Summary = { accounts: number; with_credits: number; sources: Record<string, number>; calls_today: number; calls_month: number };

const PROVIDER: Record<string, string> = { email: "Email", google: "Google", linkedin_oidc: "LinkedIn" };
const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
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
  await runAction(`/admin${q ? `?q=${encodeURIComponent(q)}` : ""}`, () =>
    `${delta > 0 ? "Gave" : "Took back"} 5 runs ${delta > 0 ? "to" : "from"} ${who}: ${hostedLimits(bonus).runs} a month now.`, async () => {
    if (!isId(user)) throw new Error("bad user id");
    const { data, error } = await supabase.rpc("admin_change_bonus", { p_user: user, p_delta: delta });
    if (error) throw new Error(error.message);
    bonus = data as number;
  });
}

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const sp = await searchParams;
  const { supabase } = await requireAdmin();
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const [{ data: rows, error }, { data: summary }] = await Promise.all([
    supabase.rpc("admin_list_accounts", { p_search: q || null }),
    supabase.rpc("admin_summary"),
  ]);
  if (error) throw new Error(error.message);
  const list = (rows ?? []) as Row[];
  const s = (summary ?? { accounts: 0, with_credits: 0, sources: {}, calls_today: 0, calls_month: 0 }) as Summary;
  const sources = Object.entries(s.sources).sort((a, b) => b[1] - a[1]);

  return (
    <section className="max-w-3xl space-y-5">
      <div>
        <h1>Admin</h1>
        <p className="hint mt-1">
          {s.accounts} accounts · {s.with_credits} with beta credits · Job Hunter&apos;s AI today {s.calls_today} of 100 calls, this month {s.calls_month} of 1,500.
        </p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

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
                    Prepare: {Number(r.runs_used)} of {limits.runs} this month
                    {r.bonus > 0 && <span className="hint"> (5 + {r.bonus} beta credits)</span>}
                  </p>
                </div>
                <form className="flex gap-2">
                  <input type="hidden" name="user" value={r.user_id} />
                  <input type="hidden" name="who" value={who} />
                  <input type="hidden" name="q" value={q} />
                  <SubmitButton formAction={giveAction} className="btn btn-primary">+5 runs</SubmitButton>
                  {r.bonus > 0 && <SubmitButton formAction={takeAction} className="btn">−5</SubmitButton>}
                </form>
              </li>
            );
          })}
        </ul>
      )}
      {list.length === 200 && <p className="hint">Showing the newest 200. Search to find someone else.</p>}
      <p className="hint">Beta credits raise that person&apos;s monthly allowance on Job Hunter&apos;s AI until you take them back. The shared limits above still apply to everyone. Every change is logged.</p>
    </section>
  );
}
