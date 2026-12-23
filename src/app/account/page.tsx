import Link from "next/link";
import { siteOrigin } from "@/lib/site-origin";
import { InviteFriends } from "@/components/account/InviteFriends";
import { Insiders } from "@/components/account/Insiders";
import { getInsider, getInviteState } from "@/lib/services/friend-invites";
import { extraRunsText, runsNum } from "@/lib/credits";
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
import { hostedCopy, hostedEnabled, hostedEngine } from "@/lib/ai/hosted";
import { getHostedQuota } from "@/lib/services/hunt";
import { disconnectAiKeyAction, hostedAiAction } from "./ai-actions";
import { getEmailChoices, saveEmailChoices } from "@/lib/services/email-choices";
import { getTelegramLink } from "@/lib/services/messaging";
import { telegramEnabled } from "@/lib/telegram";
import { TelegramChannel } from "@/components/assistant/TelegramChannel";
import { TutorialButton } from "@/components/TutorialButton";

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

async function emailChoicesAction(formData: FormData) {
  "use server";
  const { supabase, user } = await requireUser();
  await runAction("/account", "Email choices saved.", () =>
    saveEmailChoices({ supabase, userId: user.id }, { updates: formData.get("updates") === "on", offers: formData.get("offers") === "on" }));
}

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const byok = byokEnabled();
  const [hostedOn, engine] = await Promise.all([hostedEnabled(), hostedEngine()]);
  const ai = hostedCopy(engine);
  const [account, deletion, connections, hosted, emails, telegram, invites, insiders] = await Promise.all([
    getAccount(ctx), getDeletionState(ctx), byok ? listAiConnections(ctx) : Promise.resolve([]), hostedOn ? getHostedQuota(ctx, new Date(), engine.provider) : null, getEmailChoices(ctx),
    // A convenience: the page shows without it.
    getTelegramLink(ctx).catch(() => null),
    // Extra runs come from Job Hunter's AI, so these show only while it is on. Conveniences too.
    hostedOn ? getInviteState(ctx).catch(() => null) : null,
    hostedOn ? getInsider(ctx).catch(() => null) : null,
  ]);
  const origin = await siteOrigin();
  const ends = trialEndsAt(account?.trial_started_at ?? null);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  return (
    <section className="max-w-2xl space-y-5">
      <div className="page-title"><h1>Settings</h1><TutorialButton page="settings" /></div>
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
      {hosted && !deletion && (
        <form action={hostedAiAction} className="card space-y-2">
          <h2>Job Hunter&apos;s AI</h2>
          <p>
            {hosted.agreed ? "On. " : "Off. "}
            Drafts your CV wording and cover notes on the Hunt page, with nothing to set up. You have {runsNum(hosted.monthly)} of {hosted.cap} free runs left this month{extraRunsText(hosted)}.
          </p>
          <p className="hint">
            It sends your approved profile facts, headline, skills and years of experience, any new screening questions, and the job&apos;s details to {ai.name}, only when you press Prepare. Your one free CV build sends what you enter there, only when you press Build.
            See the <Link href="/privacy#job-hunter-ai" className="link">privacy notice</Link>.
          </p>
          <input type="hidden" name="on" value={hosted.agreed ? "0" : "1"} />
          <button className="btn">{hosted.agreed ? "Turn off" : "Agree and turn on"}</button>
        </form>
      )}
      {hosted && !deletion && insiders && <Insiders insider={insiders.insider} given={insiders.given} email={user.email ?? ""} />}
      {hosted && !deletion && invites && <InviteFriends link={`${origin}/r/${invites.code}`} state={invites} />}
      {byok && !deletion && (
        <details id="ai-engine" className="card" open={!hosted || connections.length > 0}>
          <summary className="cursor-pointer"><h2 className="inline">{hosted ? "Advanced: use your own AI key" : "AI engine: bring your own key"}</h2></summary>
          <div className="mt-3 space-y-3">
          <p className="hint">
            Connect your own Gemini, OpenAI, Anthropic or OpenRouter key and Job Hunter can prepare your job packages with it.
            The provider bills any use to you, not to Job Hunter. Keys are encrypted in Supabase Vault, read only on our server,
            and used only to prepare your job packages and build your CV. This page shows only the last four characters.
          </p>
          <p className="hint">{hosted ? "You do not need a key. While one is connected, it is used instead of Job Hunter's AI, except for your one free CV build." : "You do not need a key: copying a request into your own AI app and pasting the reply back works as before."}</p>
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
        </details>
      )}
      {!deletion && (
        <div id="channels" className="card space-y-3 scroll-mt-4">
          <h2>Ask Job Hunter in chat apps</h2>
          <p className="hint">Ask what&apos;s due, what&apos;s stalled, or who you know at a company from your phone. Answers come from your own board. Job titles and company names go through Telegram; your CV never does.</p>
          <TelegramChannel link={telegram} available={telegramEnabled()} />
        </div>
      )}
      {!deletion && (
        <form id="emails" action={emailChoicesAction} className="card space-y-2">
          <h2>Emails from Job Hunter</h2>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="updates" defaultChecked={emails.updates} className="mt-1" />
            <span><strong>Updates</strong>: new features, jobs that match your profile, reminders and tips.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="offers" defaultChecked={emails.offers} className="mt-1" />
            <span><strong>Offers from our partners</strong>, sent by us. Partners do not get your details.</span>
          </label>
          <p className="hint">Account emails, such as password resets, always arrive. Alert emails are set on the <Link href="/alerts" className="link">Job alerts</Link> page. See the <Link href="/privacy#emails" className="link">privacy notice</Link>.</p>
          <button className="btn">Save email choices</button>
        </form>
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
