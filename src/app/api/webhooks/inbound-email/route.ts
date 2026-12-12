import { inboundAuthorised } from "@/lib/inbound-auth";
import { redact } from "@/lib/redact";
import { ingestEmail, inboundEnabled, resendBodyFetcher } from "@/lib/services/inbound-email";
import { normalizeInbound } from "@/lib/sources/inbound-email";
import { anonClient } from "@/lib/supabase/anon";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Larger webhook bodies are refused before they are parsed. */
const MAX_REQUEST = 3_000_000;

/**
 * Inbound email from Resend or Brevo: candidates' forwarded job alerts and Gmail forwarding
 * confirmations. Needs the inbound secret (INBOUND_EMAIL_SECRET, else CRON_SECRET); writes only
 * through the database's cron-secret functions. Never logs addresses, subjects or bodies. An email
 * we do not use still gets 200, so the provider does not retry it.
 */
export async function POST(req: Request) {
  if (!inboundAuthorised(req)) return Response.json({ ok: false }, { status: 401 });
  if (!inboundEnabled()) return Response.json({ ok: true, off: true });
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return Response.json({ ok: false }, { status: 503 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_REQUEST) return Response.json({ ok: false }, { status: 413 });

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > MAX_REQUEST) return Response.json({ ok: false }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ ok: false, error: "invalid JSON" }, { status: 400 });
  }

  const emails = normalizeInbound(body);
  const resendKey = process.env.RESEND_API_KEY;
  const deps = { anon: anonClient(), cronSecret, fetchResendBody: resendKey ? resendBodyFetcher(resendKey) : undefined };
  let extracted = 0;
  let inserted = 0;
  let verifications = 0;
  let ignored = 0;
  try {
    for (const email of emails) {
      const r = await ingestEmail(email, deps);
      if (r.kind === "jobs") { extracted += r.extracted; inserted += r.inserted; }
      else if (r.kind === "verification") verifications += r.stored ? 1 : 0;
      else ignored += 1;
    }
  } catch (e) {
    console.error("[inbound email failed]", redact(e instanceof Error ? e.message : "unknown"));
    return Response.json({ ok: false }, { status: 500 });
  }
  return Response.json({ ok: true, extracted, inserted, ...(verifications ? { verifications } : {}), ...(ignored ? { ignored } : {}) });
}
