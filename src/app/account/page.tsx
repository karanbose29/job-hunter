import { Flash } from "@/components/Flash";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { deleteAccount, getDeletionState } from "@/lib/services/account";
import { getAccount, trialEndsAt } from "@/lib/services/profile";
import { signOutAction } from "@/app/session-actions";
import { UserError } from "@/lib/services/types";
import { AiKeyForm } from "@/components/AiKeyForm";
import { PROVIDER_INFO } from "@/lib/ai/providers";
import { byokEnabled, listAiConnections } from "@/lib/services/ai-connections";
import { disconnectAiKeyAction } from "./ai-actions";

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
  const ctx = { supabase, userId: user.id };
  const byok = byokEnabled();
  const [account, deletion, connections] = await Promise.all([
    getAccount(ctx), getDeletionState(ctx), byok ? listAiConnections(ctx) : Promise.resolve([]),
  ]);
  const ends = trialEndsAt(account?.trial_started_at ?? null);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  return (
    <section className="max-w-2xl space-y-5">
      <h1>Settings</h1>
      <Flash ok={sp.ok} err={sp.err} />
      <div className="card space-y-1">
        <p><strong>Signed in as</strong> {user.email}</p>
        {ends ? (
          <p>Your free period started {fmt(new Date(account!.trial_started_at!))} and ends {fmt(ends)}. No card is needed and you will not be charged automatically.</p>
        ) : (
          <p>Your 30-day free period starts when you approve your profile.</p>
        )}
        <p className="hint">Paid plans are not available yet. When your free period ends you will keep your records, export and deletion.</p>
        <form action={signOutAction}><button className="btn mt-2">Sign out</button></form>
      </div>
      {byok && !deletion && (
        <div id="ai-engine" className="card space-y-3">
          <h2>AI engine: bring your own key</h2>
          <p className="hint">
            Connect your own Gemini, OpenAI, Anthropic or OpenRouter key and Job Hunter can prepare your job packages with it.
            The provider bills any use to you, not to Job Hunter. Keys are encrypted in Supabase Vault, read only on our server,
            and used only to prepare your job packages. This page shows only the last four characters.
          </p>
          <p className="hint">You do not need a key: copying a request into your own AI app and pasting the reply back works as before.</p>
          {connections.length > 0 && (
            <ul className="space-y-2">
              {connections.map((c) => (
                <li key={c.provider} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2" style={{ borderColor: "var(--border)" }}>
                  <div>
                    <p><strong>{PROVIDER_INFO[c.provider].label.replace(/ \(.*\)$/, "")}</strong> <span className="font-mono">{c.key_hint}</span></p>
                    <p className="hint">
                      Model {c.default_model}.{" "}
                      {!c.is_valid ? <span className="text-bad">The provider rejected this key last time; connect a new one.</span>
                        : c.verified_at ? `Checked ${new Date(c.verified_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.`
                        : "Not checked yet."}
                    </p>
                  </div>
                  <form action={disconnectAiKeyAction}>
                    <input type="hidden" name="provider" value={c.provider} />
                    <button className="btn btn-danger">Disconnect</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <AiKeyForm connected={connections.map((c) => c.provider)} />
        </div>
      )}
      <div className="card space-y-2">
        <h2>Export your data</h2>
        <p className="hint">Download your Job Hunter records as a JSON file, with links to your original CV files that work for 24 hours. Your sign-in details and any AI key are left out.</p>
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
