import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { INSIDER_CONSENT, showWhatsApp } from "@/lib/insiders";
import { INSIDER_RUNS } from "@/lib/credits";
import type { Insider } from "@/lib/services/friend-invites";
import { joinInsidersAction, leaveInsidersAction } from "@/app/account/insider-actions";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

/** Job Hunter Insiders on Settings: join with a WhatsApp number and email, or see it and leave. */
export function Insiders({ insider, given, email }: { insider: Insider | null; given: string | null; email: string }) {
  if (insider) {
    return (
      <section id="insiders" aria-labelledby="insiders-h" className="card space-y-3 scroll-mt-4">
        <h2 id="insiders-h">Job Hunter Insiders</h2>
        <p>
          You joined on {day(insider.agreed_at)}.{" "}
          {given ? `Your ${INSIDER_RUNS} extra runs were added on ${day(given)}.` : `Your ${INSIDER_RUNS} extra runs arrive when this month's free runs are used up.`}
        </p>
        <p className="text-sm">We may contact you on WhatsApp at <strong>{showWhatsApp(insider.whatsapp)}</strong> or by email at <strong>{insider.contact_email}</strong>.</p>
        <details className="text-sm">
          <summary className="cursor-pointer">Change your number or email</summary>
          <JoinForm whatsapp={showWhatsApp(insider.whatsapp)} email={insider.contact_email} button="Save" />
        </details>
        <form action={leaveInsidersAction}>
          <SubmitButton className="btn">Leave Insiders</SubmitButton>
          <p className="hint text-sm mt-1">Leaving deletes your WhatsApp number and contact email. Runs already added stay yours.</p>
        </form>
      </section>
    );
  }
  return (
    <section id="insiders" aria-labelledby="insiders-h" className="card space-y-3 scroll-mt-4">
      <p className="flex flex-wrap items-center gap-2"><span className="tag tag-ok">{INSIDER_RUNS} extra runs</span><span className="hint text-sm">Optional</span></p>
      <h2 id="insiders-h">Join Job Hunter Insiders</h2>
      <p>Help shape Job Hunter. Insiders are the people we ask first about what works and what to build next.</p>
      <ul className="list-disc pl-5 space-y-1 text-sm">
        <li><strong>{INSIDER_RUNS} extra AI runs</strong>, added automatically when your free runs for the month are used up{given ? "" : ", kept until you use them"}.</li>
        <li>Try new features before everyone else.</li>
        <li>Tell the founder directly what would help your search, on WhatsApp or a short call.</li>
      </ul>
      {given && <p className="hint text-sm">You already received your {INSIDER_RUNS} Insider runs on {day(given)}, so joining again does not add more.</p>}
      <JoinForm whatsapp="" email={email} button="Join Insiders" />
      <p className="hint text-sm">Joining is optional and changes nothing else about your account. See the <Link href="/privacy#insiders" className="link">privacy notice</Link>.</p>
    </section>
  );
}

function JoinForm({ whatsapp, email, button }: { whatsapp: string; email: string; button: string }) {
  return (
    <form action={joinInsidersAction} className="space-y-3 mt-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label">WhatsApp number</span>
          <input name="whatsapp" type="tel" inputMode="tel" autoComplete="tel" required maxLength={20} defaultValue={whatsapp} placeholder="98765 43210" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Email for feedback</span>
          <input name="email" type="email" autoComplete="email" required maxLength={254} defaultValue={email} className="input w-full" />
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="agree" required className="mt-1" />
        <span>{INSIDER_CONSENT}</span>
      </label>
      <SubmitButton className="btn">{button}</SubmitButton>
    </form>
  );
}
