import { PostHog } from "posthog-node";

let posthogServer: PostHog | null = null;

/**
 * Server-side PostHog client for error tracking. Returns null when no token is configured so a missing
 * PostHog setup never breaks the app. Short-lived serverless invocations flush right after each capture.
 */
export function getPostHogServer(): PostHog | null {
  const token = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!token) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("NEXT_PUBLIC_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_KEY is configured");
    }
    return null;
  }
  posthogServer ??= new PostHog(token, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com",
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 2000,
    fetchRetryCount: 0,
    // Uncaught exceptions and unhandled promise rejections (Node.js runtime only).
    enableExceptionAutocapture: process.env.NEXT_RUNTIME === "nodejs",
  });
  return posthogServer;
}

/**
 * Capture one product event for a signed-in user (distinctId is the Supabase user id, the same id the browser
 * identifies with). Never throws and never stalls the caller: a PostHog failure is swallowed. Properties must
 * not contain PII; that belongs on the person.
 */
export async function captureServerEvent(distinctId: string, event: string, properties?: Record<string, unknown>): Promise<void> {
  try {
    const posthog = getPostHogServer();
    if (!posthog) return;
    posthog.capture({ distinctId, event, properties });
    await posthog.flush().catch(() => {});
  } catch {
    // Analytics must never break the action.
  }
}

/**
 * Capture one AI Observability event ($ai_generation, $ai_span) for an LLM call, through captureAi so large
 * prompts are accepted. Without a distinctId the event is anonymous (no person profile is created). Like
 * captureServerEvent it never throws, and its wait is bounded by the client's 2 second request timeout.
 */
export async function captureServerAi(distinctId: string | null | undefined, event: string, properties: Record<string, unknown>): Promise<void> {
  try {
    const posthog = getPostHogServer();
    if (!posthog) return;
    posthog.captureAi({
      distinctId: distinctId || "ai-observability-anonymous",
      event,
      properties: distinctId ? properties : { ...properties, $process_person_profile: false },
    });
    await posthog.flush().catch(() => {});
  } catch {
    // Analytics must never break an LLM call that worked.
  }
}
