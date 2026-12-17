import "server-only";

/**
 * Sends one email through Resend's HTTP API (free plan, sending-only key). Used for alert digests
 * the candidate turned on (only when ALERTS_EMAIL_ENABLED=1) and for beta invites sent from /admin.
 */
/** Alert digests carry unsubscribe links; a one-off invite has none. */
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

/**
 * Sends up to 100 emails in one request (Resend's batch API), so a CSV of invites goes out at once
 * instead of at 2 a second. All or nothing: Resend checks the whole batch before sending any.
 */
export async function resendBatch(apiKey: string, mails: Omit<Mail, "unsubscribeUrl" | "oneClickUrl">[], fetcher: typeof fetch = fetch): Promise<{ ok: true } | { ok: false; error: string }> {
  if (mails.length === 0) return { ok: true };
  if (mails.length > 100) return { ok: false, error: "At most 100 emails in one batch" };
  try {
    const res = await fetcher("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(mails.map((m) => ({ from: FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html }))),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) return { ok: true };
    // Never log or store recipients or bodies; the status code is enough to diagnose (429 is the daily limit).
    return { ok: false, error: `Email service answered ${res.status}` };
  } catch {
    return { ok: false, error: "Email service unreachable" };
  }
}
