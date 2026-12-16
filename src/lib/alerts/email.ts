import "server-only";

/**
 * Sends one email through Resend's HTTP API (free plan, sending-only key). Used only for alert
 * digests the candidate turned on, and only when ALERTS_EMAIL_ENABLED=1 and RESEND_API_KEY is set.
 */
/** Update emails carry unsubscribe links; account emails (such as "you're in") leave them out. */
export type Mail = { to: string; subject: string; text: string; html: string; unsubscribeUrl?: string; oneClickUrl?: string };
export type Sender = (m: Mail) => Promise<{ ok: true } | { ok: false; error: string }>;

export const FROM = "Job Hunter <hello@job-hunter.tech>";

export function resendSender(apiKey: string, fetcher: typeof fetch = fetch): Sender {
  return async (m) => {
    try {
      const res = await fetcher("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html,
          ...(m.oneClickUrl ? { headers: { "List-Unsubscribe": `<${m.oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return { ok: true };
      // Never log or store the recipient or body; the status code is enough to diagnose.
      return { ok: false, error: `Email service answered ${res.status}` };
    } catch {
      return { ok: false, error: "Email service unreachable" };
    }
  };
}
