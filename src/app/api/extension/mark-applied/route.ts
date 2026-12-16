import { z } from "zod";
import { betaStatus } from "@/lib/beta";
import { sameOriginOrExtension } from "@/lib/same-origin";
import { markApplied } from "@/lib/services/hunt-page";
import { UserError } from "@/lib/services/types";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const body = z.object({ jobId: z.string().uuid() });
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

/** The candidate says, in the side panel, that they submitted this application themselves. Same move as on the Hunt page. */
export async function POST(req: Request) {
  if (!sameOriginOrExtension(req)) return json({ error: "Cross-site requests are not accepted." }, 403);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "Send JSON." }, 415);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return json({ error: "Sign in first." }, 401);
  if ((await betaStatus(supabase, data.user.id)) !== "approved") return json({ error: "Your account is waiting for approval." }, 403);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Choose an application." }, 400);
  try {
    await markApplied({ supabase, userId: data.user.id }, parsed.data.jobId);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 409);
    if (e instanceof Error && /account is being deleted/.test(e.message)) return json({ error: "Your account is being deleted, so changes are no longer saved." }, 409);
    console.error("[extension mark applied]", e instanceof Error ? e.message : "unknown");
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
