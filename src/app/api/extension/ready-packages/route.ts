import { sameOriginOrExtension } from "@/lib/same-origin";
import { betaStatus } from "@/lib/beta";
import { loadExtensionData } from "@/lib/services/extension";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });

/**
 * The signed-in candidate's approved packages and answers, for the Chrome extension's side panel.
 * It uses their normal session cookie and their own database access. No CORS header is sent, so
 * another site's page cannot read it.
 */
export async function GET(req: Request) {
  if (!sameOriginOrExtension(req)) return json({ error: "Cross-site requests are not accepted." }, 403);
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return json({ error: "Sign in first." }, 401);
  if ((await betaStatus(supabase, data.user.id)) !== "approved") return json({ error: "Your account is waiting for approval." }, 403);
  try {
    return json(await loadExtensionData({ supabase, userId: data.user.id }));
  } catch (e) {
    console.error("[extension packages]", e instanceof Error ? e.message : "unknown");
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}
