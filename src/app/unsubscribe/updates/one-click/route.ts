import { unsubscribeMarketing } from "@/lib/services/email-choices";
import { anonClient } from "@/lib/supabase/anon";

/** One-click unsubscribe (RFC 8058) for update and offer emails: email apps POST here from the List-Unsubscribe header. */
export async function POST(req: Request) {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  try {
    await unsubscribeMarketing(anonClient(), t);
  } catch {
    // Answer the same either way; the email app cannot act on a failure.
  }
  return new Response(null, { status: 200 });
}
