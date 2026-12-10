import { redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { deleteAccount } from "@/lib/services/account";
import { getAccount, trialEndsAt } from "@/lib/services/profile";
import { createClient } from "@/lib/supabase/server";
import { UserError } from "@/lib/services/types";

async function signOut() {
  "use server";
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

async function deleteAction(formData: FormData) {
  "use server";
  const { supabase, user } = await requireUser();
  await runAction("/account", "Your account and data were deleted.", async () => {
    if (String(formData.get("confirm")).trim().toUpperCase() !== "DELETE") throw new UserError("Type DELETE to confirm.");
    await deleteAccount({ supabase, userId: user.id });
  }, "/");
}

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const account = await getAccount({ supabase, userId: user.id });
  const ends = trialEndsAt(account?.trial_started_at ?? null);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  return (
    <section className="max-w-2xl space-y-5">
      <h1>Account</h1>
      <Flash ok={sp.ok} err={sp.err} />
      <div className="card space-y-1">
        <p><strong>Signed in as</strong> {user.email}</p>
        {ends ? (
          <p>Your free period started {fmt(new Date(account!.trial_started_at!))} and ends {fmt(ends)}. No card is needed and you will not be charged automatically.</p>
        ) : (
          <p>Your 30-day free period starts when you approve your profile.</p>
        )}
        <p className="hint">Paid plans are not available yet. When your free period ends you will keep your records, export and deletion.</p>
        <form action={signOut}><button className="btn mt-2">Sign out</button></form>
      </div>
      <div className="card space-y-2">
        <h2>Export your data</h2>
        <p className="hint">Download everything Job Hunter holds about you as a JSON file, with links to your original CV files that work for 24 hours.</p>
        <a href="/account/export" className="btn">Download export</a>
      </div>
      <form action={deleteAction} className="card space-y-2">
        <h2 className="text-bad">Delete your account</h2>
        <p className="hint">Deletes your profile, CV files, jobs, applications, notes and documents, then your login. This cannot be undone.</p>
        <label htmlFor="confirm" className="label">Type DELETE to confirm</label>
        <input id="confirm" name="confirm" className="input" autoComplete="off" />
        <button className="btn btn-danger">Delete my account</button>
      </form>
    </section>
  );
}
