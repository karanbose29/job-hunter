import "server-only";
import { after } from "next/server";
import { anonClient } from "@/lib/supabase/anon";
import { deliverForMe, deliveryDue, fillCatalogIfStale, lastDelivery } from "./catalog";
import type { getProfileState } from "./profile";
import { refreshMatches } from "./sources";
import type { Ctx } from "./types";

type Profile = NonNullable<Awaited<ReturnType<typeof getProfileState>>["approved"]>;
const log = (what: string) => (e: unknown) => console.error(`[${what}]`, e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");

/**
 * New postings and matches, as on Jobs: only a first delivery for this profile waits. If it cannot
 * run, the page still shows what is there. Reading companies not read for a day (up to 20 s) runs
 * after the page is sent, so a page that calls this needs maxDuration = 60.
 */
export async function freshen(c: Ctx, profile: Profile) {
  const last = await lastDelivery(c).catch((e) => { log("jobs for you")(e); return null; });
  const due = deliveryDue(last, profile.id);
  if (due === "first") await deliverForMe(c).catch(log("jobs for you"));
  after(async () => {
    const filled = await fillCatalogIfStale(c, anonClient(), process.env.CRON_SECRET, 20_000).catch((e) => { log("company list")(e); return false; });
    if (filled || due === "stale") await deliverForMe(c, { force: filled }).catch(log("jobs for you"));
  });
  await refreshMatches(c, profile).catch(log("matching"));
}
