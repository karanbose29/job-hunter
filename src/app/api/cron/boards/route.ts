import { cronAuthorised } from "@/lib/cron";
import { runBoardChecks } from "@/lib/services/board-checks";
import { sourcesEnabled } from "@/lib/services/sources";
import { anonClient } from "@/lib/supabase/anon";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily re-check of followed job boards, called by Vercel Cron with `Authorization: Bearer
 * $CRON_SECRET`, half an hour before alert emails. Does nothing unless JOB_SOURCES_ENABLED=1; the
 * same secret must be registered in the database (alert_cron_keys).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!cronAuthorised(req, secret)) return Response.json({ ok: false }, { status: 401 });
  if (!sourcesEnabled()) return Response.json({ ok: true, off: true });
  try {
    return Response.json({ ok: true, ...(await runBoardChecks({ anon: anonClient(), secret })) });
  } catch (e) {
    console.error("[board checks failed]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
    return Response.json({ ok: false }, { status: 500 });
  }
}
