import "server-only";
import { SeverityNumber, type Logger } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { after } from "next/server";

/**
 * PostHog Logs export. A dedicated logger: only lines written through logServer() leave the app. The app's
 * own console output and its redacted server_error line are not exported. To export those too, call
 * logServer() from the places that write them (or route them through this logger); that is the one change needed.
 *
 * The logger comes from this LoggerProvider, not the global OpenTelemetry logs API. Without a project token
 * nothing is created and every call is a no-op, so a missing PostHog setup never breaks the app.
 */
let provider: LoggerProvider | null = null;
let logger: Logger | null = null;

function getLogger(): Logger | null {
  if (logger) return logger;
  const token = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!token) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("NEXT_PUBLIC_POSTHOG_KEY variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_KEY is configured");
    }
    return null;
  }
  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com").replace(/\/+$/, "");
  provider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": "job-hunter" }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${host}/i/v1/logs`,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          timeoutMillis: 2000,
        }),
      }),
    ],
  });
  logger = provider.getLogger("job-hunter-server");
  return logger;
}

type Attributes = Record<string, string | number | boolean | undefined>;

/**
 * Emit one log line to PostHog Logs and return immediately. Delivery happens after the response is sent
 * (the flush is bounded by a 2 second exporter timeout and its errors are swallowed). Attributes must be
 * ids, flags and counts only: no secrets, request bodies, CV text or other user data. Pass the Supabase user
 * id as `posthogDistinctId` to link the line to the person.
 */
export function logServer(severity: "info" | "warn" | "error", body: string, attributes: Attributes = {}): void {
  try {
    const l = getLogger();
    if (!l || !provider) return;
    const clean = Object.fromEntries(Object.entries(attributes).filter(([, v]) => v !== undefined)) as Record<string, string | number | boolean>;
    l.emit({
      body,
      severityNumber: severity === "error" ? SeverityNumber.ERROR : severity === "warn" ? SeverityNumber.WARN : SeverityNumber.INFO,
      severityText: severity.toUpperCase(),
      attributes: clean,
    });
    const p = provider;
    after(async () => {
      await p.forceFlush().catch(() => {});
    });
  } catch {
    // Logging must never break the request (after() also throws outside a request scope).
  }
}
