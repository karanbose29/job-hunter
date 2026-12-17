import { cronAuthorised } from "@/lib/cron";
import { resendSender } from "@/lib/alerts/email";
import { alertEmailEnabled, runAlerts } from "@/lib/services/alerts";
import { sourcesEnabled } from "@/lib/services/sources";
import { anonClient, appUrl } from "@/lib/supabase/anon";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily alert digests, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`.
 * Does nothing unless ALERTS_EMAIL_ENABLED=1 and RESEND_API_KEY are set; the same secret must be
 * registered in the database (alert_cron_keys), which decides who is due.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!cronAuthorised(req, secret)) return Response.json({ ok: false }, { status: 401 });
  // Beta invites: clear the emails of used, revoked and expired invites (also done whenever /admin lists them).
  try {
    const purge = await anonClient().rpc("invite_purge", { p_secret: secret });
    if (purge.error) console.error("[invite purge failed]", purge.error.message);
  } catch {
    console.error("[invite purge failed]", "unreachable");
  }
  if (!alertEmailEnabled()) return Response.json({ ok: true, off: true });
  try {
    const result = await runAlerts({
      anon: anonClient(), secret, send: resendSender(process.env.RESEND_API_KEY!),
      appUrl: appUrl(new URL(req.url).origin), jobs: sourcesEnabled(),
    });
    return Response.json({ ok: true, ...result });
  } catch (e) {
    console.error("[alerts failed]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
    return Response.json({ ok: false }, { status: 500 });
  }
}
