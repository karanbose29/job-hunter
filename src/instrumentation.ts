import type { Instrumentation } from "next";
import { redact, redactPath } from "@/lib/redact";

/**
 * Server errors are logged in one redacted line (Vercel keeps runtime logs), so failures can be
 * found and grouped without copying candidates' data into logs. No third-party service is used.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest?: unknown }).digest) : undefined;
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({
    event: "server_error",
    method: request.method,
    path: redactPath(request.path),
    route: context.routePath,
    kind: context.routeType,
    digest,
    message: redact(message),
  }));

  // Also report to PostHog Error Tracking (Node.js runtime only). The message is redacted first so no
  // candidate data leaves the app, and a PostHog failure never affects the request.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { getPostHogServer } = await import("@/lib/posthog-server");
      const posthog = getPostHogServer();
      if (posthog) {
        const safeError = new Error(redact(message));
        if (err instanceof Error) {
          safeError.name = err.name;
          safeError.stack = err.stack ? redact(err.stack) : undefined;
        }
        posthog.captureException(safeError, {
          properties: {
            route: context.routePath,
            route_type: context.routeType,
            digest,
          },
        });
        await posthog.flush().catch(() => {});
      }
    } catch {
      // Error reporting must never fail the request.
    }
  }
};
