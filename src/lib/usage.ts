import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { allowedDetails, type EventDetails, type EventName } from "./usage-events";

/**
 * Counts which steps people reach, in PostHog (EU). Off unless POSTHOG_PROJECT_KEY is set.
 * Sent from our server, so no PostHog script or cookie reaches the browser and PostHog never sees
 * a visitor's IP address. What can be said is fixed in usage-events.ts.
 */
const ENDPOINT = "https://eu.i.posthog.com/i/v0/e/";
const key = () => process.env.POSTHOG_PROJECT_KEY?.trim() || null;
export const usageEnabled = () => key() !== null;

/** A code that stays the same for one account, so steps can be joined up. It is not the account id and PostHog cannot turn it back into one. */
export const usageCode = (userId: string, secret: string) => createHmac("sha256", secret).update(`usage:${userId}`).digest("hex").slice(0, 32);

export function usageBody(projectKey: string, userId: string | null, event: EventName, details: Record<string, unknown>) {
  return {
    api_key: projectKey,
    event,
    // Visitors without an account get a new code each time: counted, never followed.
    distinct_id: userId ? usageCode(userId, projectKey) : randomUUID(),
    properties: { ...allowedDetails(event, details), signed_in: userId !== null, version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local", $process_person_profile: false, $geoip_disable: true },
  };
}

/** Record one step after the response is sent. Never throws and never delays the candidate. */
export async function record<E extends EventName>(userId: string | null, event: E, details: EventDetails<E>): Promise<void> {
  const projectKey = key();
  if (!projectKey) return;
  try {
    // The browser's "do not track me" signals.
    const h = await headers();
    if (h.get("sec-gpc") === "1" || h.get("dnt") === "1") return;
    const body = JSON.stringify(usageBody(projectKey, userId, event, details));
    after(async () => {
      try {
        await fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(3000) });
      } catch {
        // Measurement is never worth an error.
      }
    });
  } catch {
    // Outside a request: nothing to record.
  }
}

/** The outcome word for a failed preparation, from the status huntFailure gives. */
export const failedAs = (status: number) => (status === 429 ? "limit" : status === 428 ? "needs_agreement" : status === 422 ? "ai_failed" : status >= 500 ? "error" : "refused") as "limit" | "needs_agreement" | "ai_failed" | "refused" | "error";
