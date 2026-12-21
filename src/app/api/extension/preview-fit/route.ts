import { sameOriginOrExtension } from "@/lib/same-origin";
import { previewFit, previewInput } from "@/lib/services/fit-preview";
import { UserError } from "@/lib/services/types";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

/**
 * The fit preview in the extension's side panel, for the job page in front before it is saved:
 * plain rules only, no AI and no credits. The candidate's own session; nothing sent is stored.
 */
export async function POST(req: Request) {
  if (!sameOriginOrExtension(req)) return json({ error: "Cross-site requests are not accepted." }, 403);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "Send JSON." }, 415);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return json({ error: "Sign in first." }, 401);
  const parsed = previewInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "That page could not be read as a job." }, 400);
  try {
    return json(await previewFit({ supabase, userId: data.user.id }, parsed.data));
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 409);
    console.error("[extension preview fit]", e instanceof Error ? e.message : "unknown");
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
