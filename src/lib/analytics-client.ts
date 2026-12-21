"use client";
/** Calls into PostHog from components. Each does nothing when PostHog is off or blocked. */
import { GA_OFF_FLAG, gaId, type AnalyticsEvent, type EventProps } from "@/lib/analytics";

type PostHog = typeof import("posthog-js").default;
const get = () => (typeof window === "undefined" ? undefined : (window as Window & { __jhPosthog?: PostHog }).__jhPosthog);

/** Run now if PostHog is loaded, else once it is. */
function whenReady(fn: (ph: PostHog) => void) {
  const ph = get();
  if (ph) return void tryIt(() => fn(ph));
  if (typeof window === "undefined" || !process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
  window.addEventListener("jh-posthog-ready", () => { const p = get(); if (p) tryIt(() => fn(p)); }, { once: true });
}
const tryIt = (fn: () => void) => { try { fn(); } catch { /* analytics must never break a page */ } };

export const captureEvent = (event: AnalyticsEvent, props?: EventProps) => whenReady((ph) => ph.capture(event, props));
/**
 * Link this browser's visits to the account, by its id only (no email or name), and say whether an
 * admin marked it as a test account, so PostHog can leave test accounts out of its reports.
 */
export const identifyUser = (userId: string, test = false) => whenReady((ph) => {
  if (ph.get_distinct_id() !== userId) ph.identify(userId, { test_account: test });
  else ph.setPersonProperties({ test_account: test });
});
const ADMIN_FLAG = "jh-admin-optout";
/** Admin accounts send nothing from this browser, so testing never counts; a later non-admin sign-in turns it back on. */
export const markAdmin = (admin: boolean) => whenReady((ph) => {
  if (admin) {
    if (!ph.has_opted_out_capturing()) ph.opt_out_capturing();
    localStorage.setItem(ADMIN_FLAG, "1");
  } else if (localStorage.getItem(ADMIN_FLAG)) {
    localStorage.removeItem(ADMIN_FLAG);
    ph.opt_in_capturing();
  }
});
/** After signing out, later visits in this browser are no longer linked to the account. */
export const forgetUser = () => whenReady((ph) => { if (ph._isIdentified()) ph.reset(); });

/**
 * Leave this browser out of Google Analytics while an admin or test account is signed in here: it
 * stops at once and stays off on later visits. A later sign-in to a real account turns it back on
 * from the next page load.
 */
export const markGaOff = (off: boolean) => tryIt(() => {
  const id = gaId();
  if (!id) return;
  if (off) {
    localStorage.setItem(GA_OFF_FLAG, "1");
    (window as unknown as Record<string, unknown>)[`ga-disable-${id}`] = true;
  } else localStorage.removeItem(GA_OFF_FLAG);
});
