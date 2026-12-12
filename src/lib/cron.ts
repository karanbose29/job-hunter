import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Whether a request carries Vercel Cron's `Authorization: Bearer $CRON_SECRET` (constant-time check). */
export function cronAuthorised(req: Request, secret = process.env.CRON_SECRET): secret is string {
  if (!secret || secret.length < 32) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}
