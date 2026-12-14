import Link from "next/link";
import { hostedEnabled } from "@/lib/ai/hosted";
import { usageEnabled } from "@/lib/usage";

export const metadata = { title: "Privacy · Job Hunter" };

export default function PrivacyPage() {
  const hosted = hostedEnabled();
  const usage = usageEnabled();
  return (
    <article className="max-w-3xl space-y-4 text-sm leading-relaxed">
      <h1>Privacy notice</h1>
      <p className="hint">Last updated {hosted || usage ? "14" : "13"} December 2026</p>

      <h2>What we keep</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Your email address and password. The password is stored only as a hash by our sign-in provider.</li>
        <li>If you sign in with Google or LinkedIn: your name, email address and profile picture link from that account. We do not get your Google or LinkedIn password, contacts or posts, and we do not post anything for you.</li>
        <li>CV files you upload and the text we read from them.</li>
        <li>Your profile and preferences, including each version you approve.</li>
        <li>Jobs you add or save, job boards and feeds you follow, the jobs we matched to your profile, and your application stages, notes, tasks and their history.</li>
        <li>Fit checks, the requests and documents you prepare and approve, your saved answers and message drafts, with a note of which AI app or provider was used.</li>
        <li>People you add as contacts, such as a recruiter&apos;s name and email. Only you see them, and we never contact them.</li>
        <li>If you connect your own AI key: the key itself, stored encrypted, and its last four characters so you can recognise it.</li>
        <li>Your alert settings, and a log of CV upload attempts that we use to limit abuse.</li>
      </ul>

      <h2>Where jobs come from</h2>
      <p>
        We read jobs from the public posting services that employers use to publish them (Greenhouse, Lever, Ashby and SmartRecruiters), from the
        Himalayas and We Work Remotely job feeds, and from RSS or Atom feeds you add, such as a Google Alert. To search Himalayas we send it the roles you are looking for, and nothing that says who you are. Any other job is one you added or
        sent to us yourself; we keep the link and words you send and do not open the page behind the link. We do not scrape LinkedIn, Naukri or any other site, and we never
        ask for or store your password for an employer&apos;s or job site&apos;s portal.
      </p>

      {hosted && (
        <>
          <h2 id="job-hunter-ai">If you use Job Hunter&apos;s AI</h2>
          <p>Job Hunter can draft your CV wording, cover notes and answers for you, using Google&apos;s Gemini. This is optional: you can use your own AI app or key instead.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>We ask you before the first draft and keep the date you agreed. You can turn it off on the Settings page at any time; nothing is sent after that.</li>
            <li>Only when you ask for a draft, we send Google your approved profile facts, headline, years of experience and skills, the job&apos;s details, and any new screening questions. If you choose to adapt an earlier application, we also send its CV wording, its cover note, and that job&apos;s title and company. We do not add your name, email or phone number, but anything you wrote inside a fact is sent as it is. We do not send your CV file.</li>
            <li>We use Google&apos;s paid service. Under its terms Google does not use what we send, or the drafts, to improve its products, and keeps logs for a limited time to detect misuse. Google may process them outside India.</li>
            <li>We count how many drafts you have made this month, to keep to the free limit.</li>
          </ul>
        </>
      )}

      <h2>If you connect your own AI key</h2>
      <p>
        This is optional, and offered on the Settings page where it is available. You can always copy a request into your own AI app instead,
        with no key.
      </p>
      <ul className="list-disc pl-5 space-y-1">
        <li>You can connect a Gemini, OpenAI, Anthropic or OpenRouter key. It is encrypted at rest in Supabase Vault, read only on our server, never shown again and never written to our logs.</li>
        <li>We use it for two things: one very short test message when you save it, and preparing applications when you ask us to.</li>
        <li>To prepare an application we send that provider your approved profile facts, headline, years of experience and skills, the job&apos;s details, and any new screening questions. If you choose to adapt an earlier application, we also send its CV wording, its cover note, and that job&apos;s title and company. We do not add your name, email or phone number, but anything you wrote inside a fact is sent as it is.</li>
        <li>The provider handles what it receives under its own terms, and bills you for it. On Gemini&apos;s free tier, Google may use it to improve its products. OpenRouter passes it on to the company that runs the model you choose.</li>
        <li>When you remove a key, or delete your account, the stored key is deleted straight away. An encrypted copy may stay in Supabase&apos;s backups until they expire, so you can also cancel the key itself with the provider.</li>
      </ul>

      <h2>If you use our Chrome extension</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Apart from Job Hunter itself, it can see a page only after you click its icon or its right-click item there. It does not read pages in the background.</li>
        <li>When you choose to send a page, it takes the page&apos;s address, its title and any text you selected, and opens them in Job Hunter for you to check and save. Sending is refused on ChatGPT, Claude and Gemini pages.</li>
        <li>On a page you clicked, it compares the address with your Ready applications to pick the right one. That happens in your browser; the address is not sent to us.</li>
        <li>It shows your approved documents and verified answers using your normal sign-in, and copies one only when you press Copy. It does not fill in or submit forms.</li>
      </ul>

      <h2>If you try the preview without an account</h2>
      <p>
        We read the CV you choose in our server&apos;s memory, compare its job titles, skills and city with open jobs, and drop it when the
        answer is sent. We do not save the file, its text or your results. To limit how often the preview can be used, the server keeps your
        IP address in memory for about an hour.
      </p>

      {usage && (
        <>
          <h2 id="usage">How we see what works</h2>
          <p>To learn which steps help and where people get stuck, we record a few steps in PostHog, a measurement service, on its servers in the EU (Frankfurt).</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>What we record: which kind of page was opened (such as &ldquo;Hunt&rdquo;), and that a step happened: an account was created (and whether by email, Google or LinkedIn), a CV was read, a profile was approved, a job was saved or skipped, a draft was prepared or approved, an employer&apos;s site was opened, or an application was marked as applied, with whether it worked and when.</li>
            <li>What we never put in it: your name, email address, CV, profile, drafts, answers, contacts, or the jobs and companies you look at.</li>
            <li>Steps from one account are joined by a code, not your name or email address. The code still belongs to your account, but PostHog cannot tell whose it is. Visits without an account are counted, not followed.</li>
            <li>It uses no cookies and runs no PostHog code in your browser. Our server sends the steps, so PostHog does not receive your IP address. To stop misuse, our server keeps your IP address in memory for about an hour. We do not record your screen.</li>
            <li>PostHog keeps the steps for up to a year. If your browser sends a &ldquo;Do Not Track&rdquo; or &ldquo;Global Privacy Control&rdquo; signal, we record nothing.</li>
          </ul>
        </>
      )}

      <h2>What we do not do</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>We do not sell your data, show ads, or share your data with employers or recruiters.</li>
        <li>We do not send your data to any AI provider unless you {hosted ? "agree to use Job Hunter's AI or connect your own key, and then" : "connect your own key and"} ask us to prepare an application. If you copy a request into your own AI app (such as ChatGPT, Claude or Gemini), that app&apos;s own terms and privacy settings apply to what you paste there.</li>
        <li>We do not use analytics or advertising cookies. The only cookies keep you signed in. If you pick the light or dark theme, that choice is saved in your browser only.</li>
        <li>We never submit an application for you or contact anyone on your behalf. We prepare drafts; you review them, fill in the form and submit it on the employer&apos;s site yourself.</li>
      </ul>

      <h2>Where it is stored</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li><strong>Supabase</strong> stores the database, your CV files, sign-in and any AI key you connect, in Mumbai, India.</li>
        <li><strong>Vercel</strong> runs the website. Your requests pass through its servers, which may be outside India, and it keeps short-lived request logs. These can include the address of a page you open, which for a job you share or send carries its link, title and selected text.</li>
        {hosted && <li><strong>Google</strong> runs the AI that writes your drafts, only if you agree to use it, as described above.</li>}
        {usage && <li><strong>PostHog</strong> receives the steps described under <a href="#usage" className="link">How we see what works</a>, in the EU.</li>}
        <li><strong>Your AI provider</strong>, only if you connect your own key, as described above.</li>
        <li><strong>Google</strong> and <strong>LinkedIn</strong>, only if you choose to sign in with them. They learn that you signed in to Job Hunter.</li>
        <li><strong>Resend</strong> sends account emails such as sign-up confirmation and password reset, and alert emails if you turn them on. It receives your email address and the email it sends, which for alerts includes the titles of your tasks and jobs.</li>
      </ul>

      <h2>How long we keep it</h2>
      <p>
        We keep your data while you have an account. When you delete your account from the{" "}
        <Link href="/account" className="link">Settings</Link> page, we first lock the account so nothing new is saved, then remove your
        CV files, then your login together with every record linked to it, including any AI key. This normally finishes in seconds. If it is interrupted, the
        account stays locked and the Settings page lets you finish it; until then the remaining records are kept, and we do not restore
        files that were already removed. Copies may remain in our providers&apos; backups and logs until those
        expire on the provider&apos;s schedule; we do not restore deleted accounts from them. Email hello@job-hunter.tech if deletion does not finish.
      </p>

      <h2>Your choices</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li><a href="/account/export" className="link">Download your records</a> at any time from the Settings page, including links to your original CV files. The file leaves out your sign-in details and the AI key itself.</li>
        <li>Correct your profile, or edit and delete any job, whenever you like.</li>
        <li>Remove a connected AI key, unfollow a feed or turn off alert emails at any time.</li>
        <li>Delete your account at any time.</li>
      </ul>

      <h2>Contact</h2>
      <p>Questions or requests: <a href="mailto:hello@job-hunter.tech" className="link">hello@job-hunter.tech</a>.</p>
    </article>
  );
}
