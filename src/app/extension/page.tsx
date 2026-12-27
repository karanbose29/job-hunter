import Link from "next/link";
import manifest from "../../../extension/manifest.json";
import { BETA_DOWNLOAD, demoEmbedUrl, storeUrl } from "@/lib/extension-page";

export const metadata = { title: "Chrome extension · Job Hunter" };

/**
 * Where people get the Chrome extension. Until the Chrome Web Store copy is live, it offers the beta
 * zip (built from extension/ before every deploy) with the steps to load it. Public, so the link can
 * be shared in groups before people sign up.
 */
export default function ExtensionPage() {
  const store = storeUrl();
  const demo = demoEmbedUrl();
  return (
    <section className="max-w-2xl space-y-5">
      <div className="space-y-2">
        <h1>Job Hunter for Chrome</h1>
        <p>A side panel next to any job or application page. Save the job to your board, then copy your approved cover note, CV highlights and answers into the form.</p>
        <p className="notice notice-warn m-0">For Chrome, Edge or Brave on a laptop or desktop. Phones cannot run browser extensions; on a phone, use <Link href="/share" className="link">Save jobs</Link> instead.</p>
      </div>

      {store ? (
        <div className="card space-y-3">
          <a href={store} className="btn btn-primary" target="_blank" rel="noopener noreferrer">Add to Chrome from the Chrome Web Store</a>
          <p className="hint text-sm">If you loaded the beta copy earlier, remove it on chrome://extensions first, so you do not have two.</p>
        </div>
      ) : (
        <div className="card space-y-4">
          <div className="space-y-2">
            <h2 className="text-base">Install the beta</h2>
            <p className="hint text-sm">The Chrome Web Store version is in review. Until it is out, load this copy yourself. It takes about a minute.</p>
            <a href={BETA_DOWNLOAD} download className="btn btn-primary">Download the extension (version {manifest.version})</a>
          </div>
          <ol className="list-decimal pl-5 space-y-2">
            <li>Unzip the file into a folder you will keep, such as Documents. Chrome loads it from there each time, so do not delete the folder.</li>
            <li>Open a new tab and go to <code>chrome://extensions</code>. Turn on <strong>Developer mode</strong> at the top right.</li>
            <li>Click <strong>Load unpacked</strong> and choose the unzipped folder (the one with <code>manifest.json</code> inside).</li>
            <li>Click the puzzle-piece icon in Chrome&apos;s toolbar and pin <strong>Job Hunter</strong>.</li>
            <li>Open a job page and click the Job Hunter icon. Sign in to Job Hunter if the panel asks.</li>
          </ol>
          <p className="hint text-sm">Chrome may warn about extensions in developer mode; that is normal for a copy you load yourself. This copy does not update by itself: come back here for a new version, then click the reload arrow on its card in chrome://extensions after replacing the folder.</p>
        </div>
      )}

      {demo && (
        <div className="space-y-2">
          <h2 className="text-base">Watch how to install it</h2>
          <div className="relative w-full overflow-hidden rounded-lg border border-border bg-surface" style={{ aspectRatio: "16 / 10" }}>
            <p className="hint absolute inset-0 flex items-center justify-center text-sm">Loading the walkthrough…</p>
            <iframe src={demo} title="How to install the Job Hunter Chrome extension" className="absolute inset-0 h-full w-full" loading="lazy" allow="clipboard-write; fullscreen" allowFullScreen />
          </div>
          <p className="hint text-sm">
            Not showing? <a href={demo.replace("/embed/", "/demo/")} target="_blank" rel="noopener noreferrer" className="link" data-testid="demo-link">Open the walkthrough in a new tab</a>. Some ad and privacy blockers hide it.
          </p>
        </div>
      )}

      <div className="card space-y-2">
        <h2 className="text-base">What it does and does not do</h2>
        <ul className="list-disc pl-5 space-y-1">
          <li>It reads a page only after you click its icon or its right-click item there. Nothing runs in the background.</li>
          <li>On a job&apos;s page it shows your fit before you save: the same score as Jobs and Hunt, with no AI and nothing stored.</li>
          <li>It never fills in or submits a form, and never applies for you.</li>
          <li>Only wording you approved, and answers you verified, can be copied.</li>
          <li>It never reads ChatGPT, Claude or Gemini pages.</li>
        </ul>
        <p className="hint text-sm">More in the <Link href="/privacy" className="link">privacy notice</Link>, under &quot;If you use our Chrome extension&quot;.</p>
      </div>
    </section>
  );
}
