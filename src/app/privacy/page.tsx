import Link from "next/link";
import { cvReadEnabled, hostedCopy, hostedEnabled, hostedEngine } from "@/lib/ai/hosted";
import { PROVIDER_INFO } from "@/lib/ai/providers";
import { gaId, sessionRecordingEnabled } from "@/lib/analytics";

export const metadata = { title: "Privacy · Job Hunter" };

export default async function PrivacyPage() {
  const [hosted, engine, cvRead] = await Promise.all([hostedEnabled(), hostedEngine(), cvReadEnabled()]);
  const ai = hostedCopy(engine);
  // Every company Job Hunter's AI may move to, so this notice stays true after a switch on /admin.
  const others = (["gemini", "openai", "anthropic", "openrouter"] as const)
    .filter((p) => p !== engine.provider)
    .map((p) => hostedCopy({ provider: p, model: PROVIDER_INFO[p].defaultModel }));
  const recording = sessionRecordingEnabled();
  const ga = gaId() !== null;
  return (
    <article className="max-w-3xl space-y-4 text-sm leading-relaxed">
      <h1>Privacy notice</h1>
      <p className="hint">Last updated 27 December 2026</p>

      <h2>What we keep</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Your email address and password. The password is stored only as a hash by our sign-in provider.</li>
        <li>If you sign in with Google or LinkedIn: your name, email address and profile picture link from that account. We do not get your Google or LinkedIn password, contacts or posts, and we do not post anything for you.</li>
        <li>CV files you upload and the text we read from them.</li>
        <li>Your profile and preferences, including each version you approve.</li>
        <li>Jobs you add or save, job boards and feeds you follow, the jobs we matched to your profile, and your application stages, interview times, notes, tasks and their history. Also the companies you add to your watchlist, and the dashboard reminders you snooze, dismiss or mark done (with the reason, if you pick one). When you skip a match on Hunt and give a reason, we keep the company, place or job title it names, so similar jobs sort lower; you can remove these on your profile.</li>
        <li>Fit checks, the requests and documents you prepare and approve, your saved answers and message drafts, with a note of which AI app or provider was used.</li>
        <li>People you add as contacts, such as a recruiter&apos;s name and email. Only you see them, and we never contact them. If you import a contacts file from LinkedIn, Google or your phone, it is read in your browser, and we keep only the names, companies, job titles, email addresses and LinkedIn links of the people you choose, up to 2,000 people. You can remove an import at any time. If you choose to, the people with a company stay in your own browser, on that device only, so we can offer the ones at companies you look at later; that copy is never uploaded, and you can forget it on the Referrals page.</li>
        <li>If you connect your own AI key: the key itself, stored encrypted, and its last four characters so you can recognise it.</li>
        <li>Your alert settings, your email choices, and a log of CV upload attempts that we use to limit abuse.</li>
        <li>Your plan, when you last signed in, and which parts of Job Hunter you have used, such as whether you have added a CV or prepared an application.</li>
        <li>If you signed up from a Job Hunter link shared in a group (such as a WhatsApp group), the name we gave that link, so we can see which groups find Job Hunter useful. And any extra applications or CV builds on Job Hunter&apos;s AI we have given you during the beta, and the beta group we put you in, if any.</li>
        <li>To run the beta, the people who run Job Hunter can see each account&apos;s name, email, sign-up and sign-in dates, use of Job Hunter&apos;s AI, how many jobs it tracks and has applied to, and the location, years of experience and first target role from its approved profile, as you wrote them. They also see, without names, how many people follow each company board and each feed Job Hunter suggests, and only the number of feeds and Google Alerts people added themselves, never their addresses. They do not see your CV, your profile facts, your documents or your letters.</li>
        <li>To make Job Hunter read CVs and find jobs better, we keep counts of what you changed before approving (such as whether the name and dates we read were right, and how many skills you kept or added) and short labels, such as a heading we did not recognise, a skill, the name of an employer you saved from outside our catalog, or how much of a draft you rewrote. We never keep CV text or drafts for this, or names, emails or phone numbers. Only totals are shown to the people who run Job Hunter, and a label only once 3 or more people have it. They are kept for up to 180 days, and deleted with your account. Each night we also check our CV reader by reading the CVs already stored here again and comparing the result with the profile each person approved, inside our own systems; only overall percentages are kept, never anything about one person. Accounts in the bin or being deleted are left out at once.</li>
        <li>When you approve your profile, each role title you added is counted in a shared list of titles, with how many people use it. Who used it is not kept, so the count stays when you delete your account. We read the titles that are not on our role list, and add good ones to it for everyone; we never add a title without reading it first.</li>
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
          <p>Job Hunter can draft your CV wording, cover notes and answers for you. It runs on {ai.name} now. This is optional: you can use your own AI app or key instead.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>We ask you before the first draft and keep the date you agreed and which company you agreed to. You can turn it off on the Settings page at any time; nothing is sent after that.</li>
            <li>Only when you ask for a draft, we send {ai.to} your approved profile facts, headline, years of experience and skills, the job&apos;s details, and any new screening questions. If you choose to adapt an earlier application, we also send its CV wording, its cover note, and that job&apos;s title and company. We do not add your name, email or phone number, but anything you wrote inside a fact is sent as it is. We do not send your CV file.</li>
            <li>If you ask us to improve your CV, we send {ai.to} your experience lines, your skills and the answers you type there, also without your name, email or phone number.</li>
            <li>If you ask us to find skills for your profile, we send {ai.to} your headline, your experience lines and the skills you have listed, also without your name, email or phone number.</li>
            <li>If you use your free CV build, we send {ai.to} the work history, results, skills and target job you type, or the profile or CV text you paste or read from a file. We take out your name, email, phone number and links first. You see and can edit that text before you press Build.</li>
            {cvRead && <li>If our reader seems to have missed jobs in a CV you uploaded and you ask us to read it again, we send {ai.to} the text of that CV. We take out your email, phone number, links and your name where we know it. Anything else in the CV, such as an address or date of birth, is sent as it is. We do not send the file.</li>}
            <li>{ai.terms} {ai.where}</li>
            <li>
              We may move Job Hunter&apos;s AI to another of these companies. If we do, nothing is sent to the new one until you agree to it.
              {" "}{others.map((o) => `${o.name}: ${o.terms}`).join(" ")}
            </li>
            <li>We count how many drafts you have made this month, and whether you have used your free CV build, to keep to the free limits.</li>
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
        <li>We use it for four things: one very short test message when you save it, preparing applications, building your CV, and improving it, the last three only when you ask us to.</li>
        <li>To prepare an application we send that provider your approved profile facts, headline, years of experience and skills, the job&apos;s details, and any new screening questions. If you choose to adapt an earlier application, we also send its CV wording, its cover note, and that job&apos;s title and company. We do not add your name, email or phone number, but anything you wrote inside a fact is sent as it is.</li>
        <li>To build your CV we send that provider the work history, results, skills and target job you type, or the profile or CV text you paste or read from a file, without your name, email, phone number and links.</li>
        <li>To improve your CV we send your experience lines, your skills and the answers you type there, also without your name, email or phone number.</li>
        <li>To find skills we send your headline, your experience lines and the skills you have listed, also without your name, email or phone number.</li>
        <li>The provider handles what it receives under its own terms, and bills you for it. On Gemini&apos;s free tier, Google may use it to improve its products. OpenRouter passes it on to the company that runs the model you choose.</li>
        <li>When you remove a key, or delete your account, the stored key is deleted straight away. An encrypted copy may stay in Supabase&apos;s backups until they expire, so you can also cancel the key itself with the provider.</li>
      </ul>

      <h2>If you use our Chrome extension</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Apart from Job Hunter itself, it can see a page only after you click its icon or its right-click item there. It does not read pages in the background.</li>
        <li>When you open its panel, click its icon or press Refresh on a page that looks like a job posting, or press Check my fit on any page, it sends us that page&apos;s address, the job&apos;s title, company and location, and its description (or the text you selected). We compare them with your approved profile to show your fit, using fixed rules and no AI, and check whether the job is already on your board. We do not store them unless you save the job. Pages that do not look like a job posting are not sent by themselves.</li>
        <li>When you choose to save a page, it takes the page&apos;s address, its title, the job&apos;s title, company and location where the page lists them (on some sites, from the job&apos;s heading on the screen), and the text you selected or, if you selected nothing, the job&apos;s description from that page, and opens them in Job Hunter for you to check and save. Sending is refused on ChatGPT, Claude and Gemini pages.</li>
        <li>On a page you clicked, it compares the address with your Ready applications to pick the right one. That happens in your browser.</li>
        <li>It shows your approved documents and verified answers using your normal sign-in, and copies one only when you press Copy. It does not fill in or submit forms.</li>
      </ul>

      {recording && (
        <>
          <h2 id="recordings">How we see what works</h2>
          <p>We use PostHog to record how people use the Job Hunter website, so we can find what is confusing or broken and fix it.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>A recording shows the pages you open, where you click and scroll, how long things take, and any errors, with your browser, device type and approximate location worked out from your IP address.</li>
            <li>Before a recording leaves your browser, we hide everything you type and the contents of your CV, profile, prepared documents, answers, notes and contacts. We do not record the sign-in pages or the Chrome extension.</li>
            <li>We also note when you reach a few steps, such as signing up, saving your profile, preparing an application, checking an answer, importing contacts, saving a job shared from another app (with the site&apos;s name, such as LinkedIn, and whether we could fill in the title), saving a found job whose fit score changed once its full description was read (by how many points, and which kind of job board) or marking a job as applied. These notes say which step and how (for example, which AI was used), never what you wrote.</li>
            <li>PostHog stores an identifier in your browser so that visits can be linked. Once you sign in, we link recordings and these notes to your account by a number, not your name or email, so we can look into a problem you report.</li>
            <li>PostHog may process this data outside India. It works out the approximate location and then discards your IP address. We keep recordings for up to 90 days, and page visits and these notes for up to a year.</li>
            <li>If your browser sends Global Privacy Control or Do Not Track, we do not record. You can also email us to stop recording your account.</li>
          </ul>
        </>
      )}

      {ga && (
        <>
          <h2 id="google-analytics">How we count visits</h2>
          <p>We use Google Analytics to count visits to the Job Hunter website and to see where visitors come from, such as a search engine or LinkedIn.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>It receives the address of each page you open, without anything after a ? or #, and with job, contact and invite numbers replaced by a placeholder. It also receives the site you came from (not the page), your browser, device type, screen size, language and approximate location worked out from your IP address.</li>
            <li>It does not receive your name, email address, account number, page titles or anything you type.</li>
            <li>Google stores an identifier in a cookie in your browser so that it can tell visits apart. We have turned off Google signals and ad personalisation, so this data is not used to show you ads.</li>
            <li>Google may process this data outside India. We keep it for up to 14 months.</li>
            <li>If your browser sends Global Privacy Control or Do Not Track, Google Analytics is not loaded.</li>
          </ul>
        </>
      )}

      <h2 id="emails">Emails we send you</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li><strong>Account emails</strong>, such as sign-up confirmation, password reset, account deletion, security notices, payment receipts and changes to these terms. We send these while you have an account.</li>
        <li><strong>Alerts</strong>, only if you turn them on.</li>
        <li><strong>Updates from Job Hunter</strong>, whether you use a free or a paid plan: new features, jobs that match your profile, reminders when you have not visited for a while, tips, offers on our own plans, and requests for feedback. Someone from our team may also write to you personally. To choose what to send, we use your name, email address, plan, when you last signed in and which parts of Job Hunter you have used, and for matching jobs the roles, skills and places in your profile.</li>
        <li><strong>Offers from our partners</strong>: from time to time we may tell you about offers from companies we work with, such as courses, CV reviews, interview coaching, recruitment firms and other services for people looking for work. We may earn a fee or commission if you take one up. We send these emails ourselves, and we do not give partners your email address, CV, profile or any other personal data. If you open an offer, the partner may learn that you came from Job Hunter, and anything you give them is covered by their own terms.</li>
        <li>Every update and offer email has an unsubscribe link that stops them in one click. Unsubscribing does not stop account emails, or alerts you have turned on.</li>
        <li>We may also show news about Job Hunter and partner offers inside the app. An offer is always marked as one.</li>
        <li>We do not use the phone number in your CV, or any other phone number, to call, text or WhatsApp you with updates or offers. If you join <a href="#insiders" className="link">Job Hunter Insiders</a>, we use the WhatsApp number you give for that only to ask for feedback.</li>
        <li><strong>Beta invites</strong>: during the beta we may email someone an invite because they asked us for one or we know them. We keep that address, and a first name if we have one for the greeting, only to send the invite, and delete them when they sign up, when we cancel the invite, or 30 days after we sent it, whichever comes first. If they sign up from it, we keep which invite or group link they used and the extra applications or CV builds it gave them.</li>
      </ul>

      <h2 id="insiders">If you join Job Hunter Insiders</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Insiders is optional. Not joining changes nothing else about your account or what you can use.</li>
        <li>When you join, we keep the WhatsApp number and email address you give for it, the date you agreed, and which wording you agreed to. We do not take them from your CV or contacts.</li>
        <li>We use them only to ask for your feedback about Job Hunter: by email, WhatsApp message or a phone or WhatsApp call. Not for updates, offers or partners, and we never give them to anyone else.</li>
        <li>You get 10 extra AI runs once, when your free runs for the month are used up. They are kept until you use them.</li>
        <li>Leave at any time on the <Link href="/account#insiders" className="link">Settings</Link> page, or by emailing us. Leaving deletes the number and email straight away. We keep only the date your 10 runs were given, so they are not given twice.</li>
      </ul>

      <h2 id="invites">If you invite a friend</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>Your invite link carries a short code. If a friend signs up with it, we record that you invited them.</li>
        <li>When your friend approves their profile, we check it is a different person: we compare its name, email, phone and CV lines with your profiles and with those of other friends you invited. This happens inside our database, and nobody sees the other person&apos;s profile. If they look alike, someone from Job Hunter reviews the two accounts before deciding.</li>
        <li>If it is a different person, you each get 5 extra AI runs, kept until you use them, for up to 5 friends.</li>
        <li>You see only how many friends signed up and were counted, never who. Your friend does not see your details either.</li>
      </ul>

      <h2>If you try the preview without an account</h2>
      <p>
        We read the CV you choose in our server&apos;s memory, compare its job titles, skills and city with open jobs, and drop it when the
        answer is sent. We do not save the file, its text or your results. To limit how often the preview can be used, the server keeps your
        IP address in memory for about an hour.
      </p>

      <h2>What we do not do</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>We do not sell your data, or share it with employers, recruiters or our partners unless you ask us to for a particular job or offer.</li>
        <li>We do not show ads from advertising networks, and they cannot track you on Job Hunter.</li>
        <li>We do not send your data to any AI provider unless you {hosted ? "agree to use Job Hunter's AI or connect your own key, and then" : "connect your own key and"} ask us to prepare an application, build or improve your CV, or find skills for it. If you copy a request into your own AI app (such as ChatGPT, Claude or Gemini), that app&apos;s own terms and privacy settings apply to what you paste there.</li>
        {recording || ga ? (
          <li>We do not use advertising cookies. Apart from the cookies that keep you signed in, {recording && ga ? "PostHog and Google Analytics each store" : recording ? "PostHog stores" : "Google Analytics stores"} an identifier in your browser, as described above. If you pick the light or dark theme, that choice is saved in your browser only.</li>
        ) : (
          <li>We do not use analytics or advertising cookies. The only cookies keep you signed in. If you pick the light or dark theme, that choice is saved in your browser only.</li>
        )}
        <li>We never submit an application for you or contact anyone on your behalf. We prepare drafts; you review them, fill in the form and submit it on the employer&apos;s site yourself.</li>
      </ul>

      <h2>Where it is stored</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li><strong>Supabase</strong> stores the database, your CV files, sign-in and any AI key you connect, in Mumbai, India.</li>
        <li><strong>Vercel</strong> runs the website. Your requests pass through its servers, which may be outside India, and it keeps short-lived request logs. These can include the address of a page you open, which for a job you share or send carries its link, title and description or selected text.</li>
        {hosted && <li><strong>{ai.to}</strong> runs the AI that writes your drafts, only if you agree to use it, as described above.</li>}
        <li><strong>Your AI provider</strong>, only if you connect your own key, as described above.</li>
        <li><strong>Google</strong> and <strong>LinkedIn</strong>, only if you choose to sign in with them. They learn that you signed in to Job Hunter. Our sign-in page also shows Google&apos;s own sign-in button, which loads from Google, so Google can see that you opened that page even if you do not use it.</li>
        <li><strong>Resend</strong> sends our emails: account emails, alert emails if you turn them on, beta invites, and updates and offers unless you unsubscribe. It receives your email address and the email it sends, which for alerts and matching jobs includes the titles of jobs and tasks.</li>
        {recording && <li><strong>PostHog</strong> keeps the recordings described above, possibly outside India.</li>}
        {ga && <li><strong>Google Analytics</strong> keeps the visit counts described above, possibly outside India.</li>}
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
      <p>
        We may also remove an account that breaks our terms, such as spam or a duplicate. We first lock it for 30 days: you cannot sign
        in and nothing can change, and we can undo it if we made a mistake (email hello@job-hunter.tech). After 30 days, or sooner if we
        decide, we delete it the same way, CV files first, then the login and every record linked to it.
      </p>

      <h2>Your choices</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li><a href="/account/export" className="link">Download your records</a> at any time from the Settings page, including links to your original CV files. The file leaves out your sign-in details and the AI key itself.</li>
        <li>Correct your profile, or edit and delete any job, whenever you like.</li>
        <li>Remove a connected AI key, unfollow a feed or turn off alert emails at any time.</li>
        <li>Turn updates and partner offers off, separately, on the <Link href="/account#emails" className="link">Settings</Link> page, or stop both with the link in any of those emails, or by emailing us.</li>
        {recording && <li>Ask us to stop recording your visits.</li>}
        <li>Delete your CV and profile at any time on the Profile page, to start again: every CV file and the text we read from it, your profile, and the fit checks and documents prepared from it. Your account, jobs and applications stay.</li>
        <li>Leave Job Hunter Insiders at any time; your WhatsApp number and contact email are deleted.</li>
        <li>Delete your account at any time.</li>
      </ul>

      <h2>Contact</h2>
      <p>Questions or requests: <a href="mailto:hello@job-hunter.tech" className="link">hello@job-hunter.tech</a>.</p>
    </article>
  );
}
