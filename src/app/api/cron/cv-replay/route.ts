import { cronAuthorised } from "@/lib/cron";
import { runCvReplay } from "@/lib/services/cv-replay";
import { anonClient } from "@/lib/supabase/anon";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Nightly CV replay, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`: the CV reader
 * reads stored CVs again with today's learning rules, and one row of totals is kept. Answers with
 * counts only. The same secret must be registered in the database (alert_cron_keys).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!cronAuthorised(req, secret)) return Response.json({ ok: false }, { status: 401 });
  try {
    const run = await runCvReplay({ anon: anonClient(), secret, source: "nightly_cron", budgetMs: 45_000 });
    return Response.json({ ok: true, ...run });
  } catch (e) {
    console.error("[cv replay failed]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
    return Response.json({ ok: false }, { status: 500 });
  }
}
