"use client";
import Link from "next/link";

/**
 * Asked once, before anything is sent to Job Hunter's AI. Agreeing starts what the candidate pressed.
 * The line above the toggle stays visible: it says who gets their details and that continuing is a yes.
 */
export function AgreeNotice({ onAgree, onCancel }: { onAgree: () => void; onCancel: () => void }) {
  return (
    <div role="group" aria-label="Agree to AI drafting" className="order-last basis-full space-y-2 pt-1">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={onAgree} aria-describedby="agree-line" autoFocus>Agree and prepare</button>
        <button type="button" className="btn" onClick={onCancel}>Not now</button>
      </div>
      <div className="text-xs leading-5 text-muted">
        <p id="agree-line">By continuing, you agree to Google&apos;s Gemini drafting this from your profile. We ask only once.</p>
        <details>
          <summary className="w-fit cursor-pointer py-1 underline">What is shared</summary>
          <p className="max-w-[46rem]">
            Your approved profile facts, headline, skills and years of experience, any new screening questions, and the job&apos;s details.
            We do not add your name, email or phone number. Google does not use this to improve its products.
            You can turn it off in Settings at any time. <Link href="/privacy#job-hunter-ai" className="underline">Privacy notice</Link>
          </p>
        </details>
      </div>
    </div>
  );
}
