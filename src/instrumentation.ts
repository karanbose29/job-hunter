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
};
