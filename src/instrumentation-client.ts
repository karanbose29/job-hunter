/**
 * PostHog in the browser, only when NEXT_PUBLIC_POSTHOG_KEY is set and the browser has not sent
 * Global Privacy Control or Do Not Track. Replays hide every input and all page text; console logs,
 * request headers and bodies are not recorded; some pages are never recorded (src/lib/analytics.ts).
 * The library loads only when it is needed, so without a key nothing extra reaches the browser.
 */
import { GA_OFF_FLAG, gaId, gaPath, optedOut, posthogHost, recordingAllowed } from "@/lib/analytics";

type PostHog = typeof import("posthog-js").default;
let ph: PostHog | null = null;

function syncRecording(path: string) {
  if (!ph) return;
  try {
    if (recordingAllowed(path) && !ph.has_opted_out_capturing()) {
      if (!ph.sessionRecordingStarted()) ph.startSessionRecording();
    } else if (ph.sessionRecordingStarted()) ph.stopSessionRecording();
  } catch { /* analytics must never break a page */ }
}

const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const nav = typeof navigator === "undefined" ? null : (navigator as Navigator & { globalPrivacyControl?: boolean; doNotTrack?: string | null });
const allowed = !!nav && !optedOut({ gpc: nav.globalPrivacyControl, dnt: nav.doNotTrack ?? (window as Window & { doNotTrack?: string }).doNotTrack });

/**
 * Google Analytics, only when NEXT_PUBLIC_GA_ID is set, under the same Global Privacy Control and Do
 * Not Track rule as PostHog. Google gets the cleaned path only (gaPath), the same title on every page,
 * no account id, and no Google signals or ad personalisation. Admin and test accounts are left out.
 */
type Gtag = (...args: unknown[]) => void;
const ga = gaId();
let gtag: Gtag | null = null;
let lastPage = "";
const gaOff = () => {
  try { return localStorage.getItem(GA_OFF_FLAG) === "1"; } catch { return false; }
};
/** The cleaned page, previous page and fixed title, or null when the page has not changed. */
function gaPage(path: string) {
  const page = location.origin + gaPath(path);
  if (page === lastPage) return null;
  // The first page keeps where the visitor came from, as a site only (no path or query).
  let referrer = lastPage;
  if (!referrer && document.referrer) {
    try { referrer = new URL(document.referrer).origin + "/"; } catch { referrer = ""; }
  }
  lastPage = page;
  return { page_location: page, page_referrer: referrer, page_title: "Job Hunter" };
}
function sendGaPage(path: string) {
  if (!gtag || !ga || gaOff()) return;
  const params = gaPage(path);
  if (!params) return;
  try {
    gtag("set", params);
    gtag("event", "page_view");
  } catch { /* analytics must never break a page */ }
}
if (ga && allowed && !gaOff()) {
  const w = window as Window & { dataLayer?: unknown[]; gtag?: Gtag };
  w.dataLayer = w.dataLayer || [];
  // gtag.js reads the arguments object itself, so this must stay a plain function.
  w.gtag = function () { w.dataLayer!.push(arguments); }; // eslint-disable-line prefer-rest-params
  gtag = w.gtag;
  // Google's tag always sends a page view of its own as it starts (send_page_view does not stop
  // it), so the cleaned page is set before the tag is configured, and the app sends no first page
  // view of its own; it sends one on each later route change (onRouterTransitionStart).
  const first = gaPage(location.pathname)!;
  gtag("set", first);
  gtag("js", new Date());
  gtag("config", ga, { ...first, send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${ga}`;
  document.head.appendChild(s);
}

if (key && allowed) {
  import("posthog-js").then(({ default: posthog }) => {
    posthog.init(key, {
      api_host: posthogHost(),
      defaults: "2025-05-24",
      capture_pageview: "history_change",
      capture_pageleave: true,
      person_profiles: "identified_only",
      respect_dnt: true,
      // Autocapture keeps which button was clicked, never its text or attributes.
      mask_all_text: true,
      mask_all_element_attributes: true,
      disable_surveys: true,
      enable_recording_console_log: false,
      session_recording: { maskAllInputs: true, maskTextSelector: "*", recordHeaders: false, recordBody: false },
      disable_session_recording: !recordingAllowed(location.pathname),
    });
    ph = posthog;
    // Recording can start a moment after a page change (the recorder loads on its own), so the page is
    // checked again every second as well: a page that must not be recorded never stays recorded.
    syncRecording(location.pathname);
    setInterval(() => syncRecording(location.pathname), 1000);
    (window as Window & { __jhPosthog?: PostHog }).__jhPosthog = posthog;
    window.dispatchEvent(new Event("jh-posthog-ready"));
  }).catch(() => { /* blocked or offline: carry on without it */ });
}

export function onRouterTransitionStart(url: string) {
  try {
    const path = new URL(url, location.href).pathname;
    syncRecording(path);
    sendGaPage(path);
  } catch { /* ignore */ }
}
