import { redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { deleteAccount, getDeletionState } from "@/lib/services/account";
import { getAccount, trialEndsAt } from "@/lib/services/profile";
import { createClient } from "@/lib/supabase/server";
import { UserError } from "@/lib/services/types";

async function signOut() {
  "use server";
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

const STOPPED = "We could not finish deleting your account. It stays locked, so nothing new is saved, and nothing is lost by trying again. Press Finish deleting, or email hello@job-hunter.tech if it keeps failing.";

async function deleteAction(formData: FormData) {
  "use server";
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  await runAction("/account", "Your account and data were deleted.", async () => {
    // A deletion already under way was confirmed when it started; resuming it needs no retyping.
    const resuming = formData.get("resume") === "1" && (await getDeletionState(ctx)) !== null;
    if (!resuming && String(formData.get("confirm")).trim().toUpperCase() !== "DELETE") throw new UserError("Type DELETE to confirm.");
    try {
      await deleteAccount(ctx);
    } catch (e) {
      console.error("[account deletion stopped]", e instanceof Error ? e.message : "unknown");
      throw new UserError(STOPPED);
    }
  }, "/");
}

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const [account, deletion] = await Promise.all([getAccount({ supabase, userId: user.id }), getDeletionState({ supabase, userId: user.id })]);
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
      {deletion ? (
        <form action={deleteAction} className="card space-y-2" aria-labelledby="deleting">
          <input type="hidden" name="resume" value="1" />
          <h2 id="deleting" className="text-bad">Account deletion in progress</h2>
          <p>
            You asked to delete your account on {new Date(deletion.requested_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.
            It has not finished yet. Your account is locked: nothing new is saved and no files can be uploaded. Some CV files may already be gone.
          </p>
          <p className="hint">Deletion cannot be cancelled once it has started. Press the button to finish it; you can do this as many times as needed.</p>
          <button className="btn btn-danger">Finish deleting my account</button>
        </form>
      ) : (
        <form action={deleteAction} className="card space-y-2">
          <h2 className="text-bad">Delete your account</h2>
          <p className="hint">
            Deletes your CV files first, then your login together with your profile, jobs, applications, notes and documents. This cannot be undone.
            Once you start, your account is locked until deletion finishes. If something interrupts it, come back here to finish it.
          </p>
          <label htmlFor="confirm" className="label">Type DELETE to confirm</label>
          <input id="confirm" name="confirm" className="input" autoComplete="off" />
          <button className="btn btn-danger">Delete my account</button>
        </form>
      )}
    </section>
  );
}
