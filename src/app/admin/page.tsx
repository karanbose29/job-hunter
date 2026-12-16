import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { resendSender } from "@/lib/alerts/email";
import { requireUser } from "@/lib/auth";
import { approvedEmail } from "@/lib/beta-email";
import { runAction } from "@/lib/action";
import { appUrl } from "@/lib/supabase/anon";
import { UserError } from "@/lib/services/types";

export const metadata = { title: "Admin · Job Hunter" };

const TABS = { waiting: "Waiting", approved: "Approved", declined: "Declined" } as const;
type Tab = keyof typeof TABS;
const isTab = (v: unknown): v is Tab => typeof v === "string" && Object.hasOwn(TABS, v);

type Row = {
  user_id: string; email: string | null; name: string | null; provider: string | null; status: Tab; how: string | null;
  join_source: string | null; wanted_role: string | null; wanted_city: string | null; requested_at: string; decided_at: string | null;
};
type Counts = { status: Partial<Record<Tab, number>>; sources: Record<string, number>; approval_required: boolean };

const HOW: Record<string, string> = { open: "no approval needed", invited_email: "invited email", code: "invite code", admin: "approved by you", existing: "joined before the beta" };
const PROVIDER: Record<string, string> = { email: "Email", google: "Google", linkedin_oidc: "LinkedIn" };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Admins only (public.app_admins); anyone else gets a plain "not found". Checked again by every database function. */
async function requireAdmin() {
  const ctx = await requireUser();
  const { data } = await ctx.supabase.rpc("is_admin");
  if (data !== true) notFound();
  return ctx;
}

// Two actions, not one button value: React replaces the name of a button that runs a server action.
async function approveAction(formData: FormData) {
  "use server";
  await decide(formData, "approved");
}

async function declineAction(formData: FormData) {
  "use server";
  await decide(formData, "declined");
}

async function decide(formData: FormData, decision: "approved" | "declined") {
  const { supabase } = await requireAdmin();
  const tab = isTab(formData.get("tab")) ? (formData.get("tab") as Tab) : "waiting";
  const ids = formData.getAll("user").map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  let summary = "";
  await runAction(`/admin?tab=${tab}`, () => summary, async () => {
    if (ids.length === 0) throw new UserError("Tick at least one person first.");
    const { data, error } = await supabase.rpc("admin_decide", { p_users: ids, p_decision: decision });
    if (error) throw new Error(error.message);
    const toTell = (data ?? []) as { user_id: string; email: string }[];
    summary = `${decision === "approved" ? "Approved" : "Declined"} ${ids.length}.`;
    if (decision !== "approved" || toTell.length === 0) return;

    const key = process.env.RESEND_API_KEY;
    if (!key) {
      summary += " No email was sent: RESEND_API_KEY is not set.";
      return;
    }
    const send = resendSender(key);
    const base = appUrl("https://job-hunter.tech");
    const sent: string[] = [];
    for (const p of toTell) if ((await send(approvedEmail(p.email, base))).ok) sent.push(p.user_id);
    if (sent.length) await supabase.rpc("admin_mark_emailed", { p_users: sent });
    summary += sent.length === toTell.length ? ` Emailed ${sent.length}.` : ` Emailed ${sent.length} of ${toTell.length}; the rest did not send.`;
  });
}

export default async function AdminPage({ searchParams }: PageProps<"/admin">) {
  const sp = await searchParams;
  const { supabase } = await requireAdmin();
  const tab: Tab = isTab(sp.tab) ? sp.tab : "waiting";
  const [{ data: rows, error }, { data: counts }] = await Promise.all([
    supabase.rpc("admin_list_access", { p_status: tab }),
    supabase.rpc("admin_access_counts"),
  ]);
  if (error) throw new Error(error.message);
  const list = (rows ?? []) as Row[];
  const c = (counts ?? { status: {}, sources: {}, approval_required: false }) as Counts;
  const sources = Object.entries(c.sources).filter(([s]) => s !== "none").sort((a, b) => b[1] - a[1]);

  return (
    <section className="max-w-3xl space-y-5">
      <div>
        <h1>Admin</h1>
        <p className="hint mt-1">
          New accounts {c.approval_required ? <strong>wait for your approval</strong> : <strong>get in straight away</strong>}.
          {" "}Change it in the Supabase SQL editor: <code>update public.beta_settings set approval_required = {c.approval_required ? "false" : "true"};</code>
        </p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      {sources.length > 0 && (
        <div className="card">
          <h2 className="text-base">Group links</h2>
          <p className="hint">Accounts from each /join link, all statuses.</p>
          <ul className="mt-2 flex flex-wrap gap-2 text-sm">
            {sources.map(([s, n]) => <li key={s} className="rounded-md border border-border px-2 py-1">{s} · {n}</li>)}
          </ul>
        </div>
      )}

      <nav className="flex gap-2" aria-label="Status">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link key={t} href={`/admin?tab=${t}`} className="btn" aria-pressed={t === tab}>
            {TABS[t]} · {c.status[t] ?? 0}
          </Link>
        ))}
      </nav>

      {list.length === 0 ? (
        <p className="card">{tab === "waiting" ? "Nobody is waiting." : `No ${TABS[tab].toLowerCase()} accounts.`}</p>
      ) : (
        <form className="space-y-3">
          <input type="hidden" name="tab" value={tab} />
          <ul className="space-y-2">
            {list.map((r) => (
              <li key={r.user_id} className="card">
                <label className="flex gap-3">
                  <input type="checkbox" name="user" value={r.user_id} aria-label={`Tick ${r.name ?? r.email ?? "this account"}`} className="mt-1 size-5 shrink-0" />
                  <span className="min-w-0 space-y-0.5">
                    <span className="block font-medium break-words">{r.name ?? r.email ?? "No email"}</span>
                    {r.name && <span className="block text-sm break-all">{r.email}</span>}
                    <span className="block hint">
                      {[r.wanted_role, r.wanted_city].filter(Boolean).join(" · ") || "No role or city given yet"}
                    </span>
                    <span className="block hint">
                      {PROVIDER[r.provider ?? ""] ?? r.provider ?? "Unknown"} · {r.join_source ? `from ${r.join_source}` : "no group link"} · signed up {when(r.requested_at)}
                      {r.how && ` · ${HOW[r.how] ?? r.how}`}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {tab !== "approved" && <SubmitButton formAction={approveAction} className="btn btn-primary">Approve ticked</SubmitButton>}
            {tab !== "declined" && <SubmitButton formAction={declineAction} className="btn btn-danger">Decline ticked</SubmitButton>}
          </div>
          {tab === "waiting" && <p className="hint">Approving emails each person that they are in. Accounts still waiting after 30 days are deleted.</p>}
          {list.length === 500 && <p className="hint">Showing the newest 500.</p>}
        </form>
      )}
    </section>
  );
}
