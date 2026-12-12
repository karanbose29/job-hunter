import "server-only";
import { timingSafeEqual } from "node:crypto";

/** The secret inbound-email webhooks must carry: INBOUND_EMAIL_SECRET, else CRON_SECRET. */
export const inboundSecret = () => process.env.INBOUND_EMAIL_SECRET || process.env.CRON_SECRET;

/**
 * Whether a webhook request carries the inbound secret, as `Authorization: Bearer …`, an
 * `x-inbound-secret` header, or a `secret` query parameter (for providers that cannot add
 * headers). Constant-time; a secret shorter than 32 characters authorises nothing.
 */
export function inboundAuthorised(req: Request, secret = inboundSecret()): boolean {
  if (!secret || secret.length < 32) return false;
  const want = Buffer.from(secret);
  const auth = req.headers.get("authorization") ?? "";
  const candidates = [
    auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "",
    req.headers.get("x-inbound-secret") ?? "",
    new URL(req.url).searchParams.get("secret") ?? "",
  ];
  return candidates.some((c) => {
    const got = Buffer.from(c);
    return got.length === want.length && timingSafeEqual(got, want);
  });
}
