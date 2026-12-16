import "server-only";
import type { Mail } from "@/lib/alerts/email";

/** The account email sent when the founder approves someone on /admin. No unsubscribe link: it is about their account. */
export function approvedEmail(to: string, appUrl: string): Mail {
  const link = `${appUrl}/dashboard`;
  const text = [
    "Good news: you're in.",
    "",
    "Your Job Hunter account is ready. Add your CV, and Job Hunter finds jobs that match it and helps you prepare each application.",
    "",
    `Start here: ${link}`,
    "",
    "Job Hunter is in beta, so tell us what works and what doesn't by replying to this email.",
    "",
    "Job Hunter",
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#1f1f1f">
<p><strong>Good news: you're in.</strong></p>
<p>Your Job Hunter account is ready. Add your CV, and Job Hunter finds jobs that match it and helps you prepare each application.</p>
<p><a href="${link}" style="display:inline-block;padding:10px 16px;background:#FF5F1F;color:#0E0E10;text-decoration:none;border-radius:6px">Open Job Hunter</a></p>
<p>Job Hunter is in beta, so tell us what works and what doesn't by replying to this email.</p>
<p>Job Hunter</p>
</body></html>`;
  return { to, subject: "You're in: your Job Hunter account is ready", text, html };
}
