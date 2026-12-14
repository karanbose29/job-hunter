"use client";
import Link from "next/link";

/** Asked once, before anything is sent to Job Hunter's AI. Agreeing starts what the candidate pressed. */
export function AgreeNotice({ onAgree, onCancel }: { onAgree: () => void; onCancel: () => void }) {
  return (
    <div role="group" aria-labelledby="agree-h" className="notice order-last basis-full space-y-2">
      <p id="agree-h" className="font-medium">Before your first draft</p>
      <p>
        Job Hunter&apos;s AI is Google&apos;s Gemini. To write your drafts we send it your approved profile facts, headline, skills and years of
        experience, any new screening questions, and the job&apos;s details. We do not add your name, email or phone number. Google does not use this to improve its products.
      </p>
      <p>We ask only once, and you can turn it off in Settings. <Link href="/privacy#job-hunter-ai" className="underline">Privacy notice</Link></p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={onAgree} autoFocus>Agree and prepare</button>
        <button type="button" className="btn" onClick={onCancel}>Not now</button>
      </div>
    </div>
  );
}
