import { cronAuthorised } from "@/lib/cron";
import { anonClient } from "@/lib/supabase/anon";

export const dynamic = "force-dynamic";

/**
 * Daily, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`: deletes beta accounts
 * that were never approved and have waited, or been declined, for 30 days (privacy notice). The
 * same secret must be registered in the database (alert_cron_keys).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!cronAuthorised(req, secret)) return Response.json({ ok: false }, { status: 401 });
  const { data, error } = await anonClient().rpc("purge_unapproved", { p_secret: secret });
  if (error) {
    console.error("[waiting list clean-up failed]", error.message);
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ ok: true, deleted: data });
}
