import { z } from "zod";
import { clientIp, rateLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { createClient } from "@/lib/supabase/server";
import { record, usageEnabled } from "@/lib/usage";
import { PAGE_NAMES, PUBLIC_PAGES } from "@/lib/usage-events";

export const dynamic = "force-dynamic";
const body = z.object({ page: z.enum(PAGE_NAMES) });
const done = (status = 204) => new Response(null, { status, headers: { "cache-control": "no-store" } });
// So one visitor cannot use up the month's free events.
const limit = rateLimiter(120, 60 * 60 * 1000);

/** One of our pages was opened. Takes the kind of page and nothing else. */
export async function POST(req: Request) {
  if (!usageEnabled()) return done();
  if (!sameOrigin(req)) return done(403);
  if (Number(req.headers.get("content-length") ?? 0) > 200) return done(400);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return done(400);
  if (limit.take(clientIp(req))) return done(429);
  const { data } = await (await createClient()).auth.getUser();
  if (!data.user && !PUBLIC_PAGES.includes(parsed.data.page)) return done();
  await record(data.user?.id ?? null, "page_opened", { page: parsed.data.page });
  return done();
}
