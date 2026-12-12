import { createClient } from "@/lib/supabase/server";
import { getInboundSetup, gmailFilterXml, inboundEnabled } from "@/lib/services/inbound-email";
import { FILTER_SENDERS } from "@/lib/sources/inbound-email";

export const dynamic = "force-dynamic";

/** The signed-in candidate's Gmail filter file, forwarding job alerts to their Job Hunter address. */
export async function GET() {
  if (!inboundEnabled()) return new Response("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return new Response("Sign in first", { status: 401 });
  const setup = await getInboundSetup({ supabase, userId: data.user.id });
  if (!setup) return new Response("Not found", { status: 404 });
  return new Response(gmailFilterXml(setup.address, FILTER_SENDERS), {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "content-disposition": 'attachment; filename="job-hunter-filters.xml"',
      "cache-control": "private, no-store",
    },
  });
}
