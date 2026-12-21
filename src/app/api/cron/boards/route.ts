import { cronAuthorised } from "@/lib/cron";
import { runBoardChecks } from "@/lib/services/board-checks";
import { backfillDetails, runCatalog } from "@/lib/services/catalog";
import { sourcesEnabled } from "@/lib/services/sources";
import { anonClient } from "@/lib/supabase/anon";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Daily job run, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`, half an hour
 * before alert emails: reads Job Hunter's company list with each posting's text (up to 25 s) and
 * delivers matched jobs to candidates (up to 8 s), reads the text of up to 150 postings their board
 * listed without it (up to 20 s), then re-checks the boards and feeds candidates follow (about
 * 10 s), inside the 120 s limit. Does nothing unless JOB_SOURCES_ENABLED=1; the
 * same secret must be registered in the database (alert_cron_keys).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!cronAuthorised(req, secret)) return Response.json({ ok: false }, { status: 401 });
  if (!sourcesEnabled()) return Response.json({ ok: true, off: true });
  try {
    const anon = anonClient();
    const catalog = await runCatalog({ anon, secret, readBudgetMs: 25_000, deliverBudgetMs: 8_000 });
    const backfill = await backfillDetails({ anon, secret, budgetMs: 20_000 });
    const boards = await runBoardChecks({ anon, secret, budgetMs: 10_000 });
    return Response.json({ ok: true, ...boards, catalog, backfill });
  } catch (e) {
    console.error("[board checks failed]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
    return Response.json({ ok: false }, { status: 500 });
  }
}
