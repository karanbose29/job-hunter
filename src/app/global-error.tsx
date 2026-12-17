"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";
import posthog from "posthog-js";

/**
 * Catches errors in the root layout and the first render, before PostHog's autocapture loads.
 * It replaces the root layout, so it must render its own html and body.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    posthog.captureException(error);
  }, [error]);
  return (
    <html lang="en">
      <body>
        <main role="alert" style={{ maxWidth: "28rem", margin: "4rem auto", padding: "0 1rem", fontFamily: "sans-serif" }}>
          <h1>Something went wrong</h1>
          <p>Your data is safe. Please reload the page to try again.</p>
        </main>
      </body>
    </html>
  );
}
