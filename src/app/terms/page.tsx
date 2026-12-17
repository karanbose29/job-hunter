import Link from "next/link";
import { hostedEnabled } from "@/lib/ai/hosted";

export const metadata = { title: "Terms · Job Hunter" };

export default async function TermsPage() {
  const hosted = await hostedEnabled();
  return (
    <article className="max-w-3xl space-y-4 text-sm leading-relaxed">
      <h1>Terms of use</h1>
      <p className="hint">Last updated 17 December 2026</p>

      <h2>What Job Hunter is</h2>
      <p>
        Job Hunter helps you organise your job search: keep your profile, find and track jobs, compare a job description with your own facts,
        and prepare wording with {hosted && "Job Hunter's AI, "}your own AI app or your own AI key. It does not apply for you, contact employers, or promise interviews or offers.
      </p>

      <h2>You review and submit</h2>
      <p>
        Job Hunter prepares CV wording, cover notes and answers as drafts. It never submits an application. You check each draft, then fill in
        and submit the form on the employer&apos;s site yourself. The Chrome extension works only when you click it, and copies text for you to paste;
        it does not fill in or submit forms.
      </p>

      <h2>Where jobs come from</h2>
      <p>
        Jobs come from public job postings and feeds listed in the <Link href="/privacy" className="link">privacy notice</Link>, or from links you add yourself. We do not scrape LinkedIn,
        Naukri or employer portals, and we never ask for your passwords to them. Postings can be out of date or wrong; check the employer&apos;s own page before you apply.
      </p>

      {hosted && (
        <>
          <h2>If you use Job Hunter&apos;s AI</h2>
          <p>
            A small number of drafts is free each month. The Hunt page shows how many are left. We may change or pause the free amount, and drafting stops for everyone when a daily limit is reached.
            AI makes mistakes, so check every line before you use it.
          </p>
        </>
      )}

      <h2>If you connect your own AI key</h2>
      <p>
        This is optional, where it is offered; copying a request into your own AI app needs no key. Use only a key you are allowed to use. Your provider bills you for it
        and its terms apply. We use the key only to check that it works and to prepare applications you ask for. You can remove it on the Settings page at any time.
      </p>

      <h2>Price</h2>
      <p>
        Your first 30 days start when you first approve your profile, and are free. No payment details are collected and nothing is charged.
        If we introduce a paid plan, we will tell you the price and terms before asking you to pay, and you will be able to export or delete your data whether or not you pay.
      </p>

      <h2>Your responsibilities</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Keep what you send to employers true. Our checks flag common problems in prepared wording but can miss others; you decide what to approve and use.</li>
        <li>Only upload your own CV and information you have the right to use.</li>
        <li>Keep your password private, and do not misuse or overload the service.</li>
      </ul>
      <p>
        We may close an account that breaks these terms, such as spam, fake or test accounts. A closed account cannot sign in, and is deleted
        with its data after 30 days unless we reopen it. Write to us if you think we closed yours by mistake.
      </p>

      <h2>The service</h2>
      <p>
        Job Hunter is provided as it is, and may change as we improve it. We work to keep your data safe and available, but cannot guarantee
        the service will always be available or error-free, so keep your own copy of anything important (you can download your records from the Settings page).
      </p>

      <h2>Emails and offers</h2>
      <p>
        We send account emails while you have an account. We may also email you, whether you use a free or a paid plan, about Job Hunter and
        about offers from our partners, and may earn a fee if you take an offer up. Partners do not get your personal data from us, and you
        can unsubscribe from updates and offers at any time. The <Link href="/privacy#emails" className="link">privacy notice</Link> has the details.
      </p>

      <h2>Ending</h2>
      <p>You can delete your account at any time from the <Link href="/account" className="link">Settings</Link> page. See the <Link href="/privacy" className="link">privacy notice</Link> for what happens to your data.</p>

      <h2>Contact</h2>
      <p><a href="mailto:hello@job-hunter.tech" className="link">hello@job-hunter.tech</a></p>
    </article>
  );
}
