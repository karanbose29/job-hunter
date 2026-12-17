/**
 * PostHog in the browser, only when NEXT_PUBLIC_POSTHOG_KEY is set and the browser has not sent
 * Global Privacy Control or Do Not Track. Replays hide every input and all page text; console logs,
 * request headers and bodies are not recorded; some pages are never recorded (src/lib/analytics.ts).
 * The library loads only when it is needed, so without a key nothing extra reaches the browser.
 */
import { optedOut, posthogHost, recordingAllowed } from "@/lib/analytics";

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
if (key && nav && !optedOut({ gpc: nav.globalPrivacyControl, dnt: nav.doNotTrack ?? (window as Window & { doNotTrack?: string }).doNotTrack })) {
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
    syncRecording(new URL(url, location.href).pathname);
  } catch { /* ignore */ }
}
