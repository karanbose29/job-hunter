import Link from "next/link";

export const metadata = { title: "Privacy · Job Hunter" };

export default function PrivacyPage() {
  return (
    <article className="max-w-3xl space-y-4 text-sm leading-relaxed">
      <h1>Privacy notice</h1>
      <p className="hint">Last updated 13 December 2026</p>

      <h2>What we keep</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Your email address and password. The password is stored only as a hash by our sign-in provider.</li>
        <li>If you sign in with Google or LinkedIn: your name, email address and profile picture link from that account. We do not get your Google or LinkedIn password, contacts or posts, and we do not post anything for you.</li>
        <li>CV files you upload and the text we read from them.</li>
        <li>Your profile and preferences, including each version you approve.</li>
        <li>Jobs you add, your application stages, notes, next actions and their history.</li>
        <li>Fit checks and the documents you prepare and approve, with a note of which AI app you said you used.</li>
      </ul>

      <h2>If you try the preview without an account</h2>
      <p>
        We read the CV you choose in our server&apos;s memory, compare its job titles, skills and city with open jobs, and drop it when the
        answer is sent. We do not save the file, its text or your results. To limit how often the preview can be used, the server keeps your
        IP address in memory for about an hour.
      </p>

      <h2>What we do not do</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>We do not sell your data, show ads, or share your data with employers or recruiters.</li>
        <li>We do not send your data to any AI provider. If you copy a request into your own AI app (such as ChatGPT, Claude or Gemini), that app&apos;s own terms and privacy settings apply to what you paste there.</li>
        <li>We do not use analytics or advertising cookies. The only cookies keep you signed in.</li>
        <li>We do not apply to jobs for you or contact anyone on your behalf.</li>
      </ul>

      <h2>Where it is stored</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li><strong>Supabase</strong> stores the database, your CV files and sign-in, in Mumbai, India.</li>
        <li><strong>Vercel</strong> runs the website. Your requests pass through its servers, which may be outside India, and it keeps short-lived request logs.</li>
        <li><strong>Google</strong> and <strong>LinkedIn</strong>, only if you choose to sign in with them. They learn that you signed in to Job Hunter.</li>
        <li><strong>Resend</strong> sends account emails such as sign-up confirmation and password reset, and alert emails if you turn them on. It receives your email address and the email it sends, which for alerts includes the titles of your tasks and jobs.</li>
      </ul>

      <h2>How long we keep it</h2>
      <p>
        We keep your data while you have an account. When you delete your account from the{" "}
        <Link href="/account" className="link">Account</Link> page, we first lock the account so nothing new is saved, then remove your
        CV files, then your login together with every record linked to it. This normally finishes in seconds. If it is interrupted, the
        account stays locked and the Account page lets you finish it; until then the remaining records are kept, and we do not restore
        files that were already removed. Copies may remain in our providers&apos; backups and logs until those
        expire on the provider&apos;s schedule; we do not restore deleted accounts from them. Email hello@job-hunter.tech if deletion does not finish.
      </p>

      <h2>Your choices</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Download everything we hold about you from the Account page at any time, including links to your original CV files.</li>
        <li>Edit your profile, or edit and delete any job, whenever you like.</li>
        <li>Delete your account at any time.</li>
      </ul>

      <h2>Contact</h2>
      <p>Questions or requests: <a href="mailto:hello@job-hunter.tech" className="link">hello@job-hunter.tech</a>.</p>
    </article>
  );
}
