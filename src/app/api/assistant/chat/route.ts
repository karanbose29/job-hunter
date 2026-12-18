import { z } from "zod";
import { rateLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { attention, handleAssistantMessage, recentMessages, userStore } from "@/lib/services/assistant-chat";
import { UserError } from "@/lib/services/types";
import { createClient } from "@/lib/supabase/server";
import { quickReplies, TEXT_MAX } from "@/lib/assistant-chat";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "private, no-store" } });
const body = z.object({ text: z.string().max(TEXT_MAX * 2) });
/** Twenty messages a minute per candidate is far more than anyone types. */
const limit = rateLimiter(20, 60_000);

async function signedIn() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user ? { supabase, userId: data.user.id } : null;
}

/** The launcher's count and the last messages, for the panel to open on. 401 signed out. */
export async function GET() {
  const ctx = await signedIn();
  if (!ctx) return json({ error: "Sign in first." }, 401);
  const withMessages = await recentMessages(ctx).catch(() => []);
  return json({ attention: await attention(ctx), messages: withMessages, quickReplies: quickReplies() });
}

/**
 * Ask Job Hunter one thing: {text} → {replyText, cards, intentMatched, quickReplies}.
 * 401 signed out; 400 bad input; 429 too many at once; 403 cross-site.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Cross-site requests are not accepted." }, 403);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: "Send JSON." }, 415);
  const ctx = await signedIn();
  if (!ctx) return json({ error: "Sign in first." }, 401);
  const wait = limit.take(ctx.userId);
  if (wait) return json({ error: `One moment. Try again in ${wait} seconds.` }, 429);

  let text: string;
  try {
    const parsed = body.safeParse(await req.json());
    if (!parsed.success) return json({ error: `Keep it to ${TEXT_MAX} characters.` }, 400);
    text = parsed.data.text;
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  try {
    return json(await handleAssistantMessage({ userId: ctx.userId, text, channel: "web" }, userStore(ctx)));
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error("[assistant chat]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>").slice(0, 200) : "unknown");
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}
