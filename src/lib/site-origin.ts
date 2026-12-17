import "server-only";
import { headers } from "next/headers";
import { appUrl } from "@/lib/supabase/anon";

/** This site's address as the browser reached it (or APP_URL), for links people are sent. */
export async function siteOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return appUrl(host ? `${proto}://${host}` : "https://job-hunter.tech");
}
