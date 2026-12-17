"use client"; // Error boundaries must be Client Components

import Link from "next/link";
import { useEffect } from "react";
import posthog from "posthog-js";

/**
 * Shown when a page could not load its data. Reads that fail are errors, never empty lists, so
 * the candidate sees this (and can retry) instead of a page that silently looks empty.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    // Error boundaries catch the error before PostHog's autocapture sees it, so report it here.
    posthog.captureException(error);
  }, [error]);
  const digest = typeof error === "object" && error && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  return (
    <section className="max-w-md space-y-4" role="alert">
      <h1>We could not load this page</h1>
      <p>Your data is safe. Something went wrong while reading it, so we are not showing a page that might look empty or out of date.</p>
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" onClick={() => retry()}>Try again</button>
        <Link href="/track" className="btn">Go to Track</Link>
      </div>
      <p className="hint">
        If this keeps happening, email <a className="link" href="mailto:hello@job-hunter.tech">hello@job-hunter.tech</a>
        {digest ? <> and mention reference {digest}</> : null}.
      </p>
    </section>
  );
}
