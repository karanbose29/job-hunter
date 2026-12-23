/**
 * PostHog: masked session replays, page views and a few product events. Everything is off unless
 * NEXT_PUBLIC_POSTHOG_KEY is set; the privacy notice shows its section, and drops "the only cookies
 * keep you signed in", from the same check. Shared by the browser and the server, so nothing here
 * may import either side's code.
 */
export const sessionRecordingEnabled = () => Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY);

/** Where events go. Job Hunter's project is in PostHog's US region. */
export const posthogHost = () => process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";

/** PostHog's own app for this project, for the link on /admin, or null if the project id is not set. */
export function posthogAppUrl(): string | null {
  const id = process.env.POSTHOG_PROJECT_ID?.trim();
  if (!sessionRecordingEnabled() || !id || !/^\d{1,12}$/.test(id)) return null;
  const app = posthogHost().replace("://us.i.posthog.com", "://us.posthog.com").replace("://eu.i.posthog.com", "://eu.posthog.com");
  return `${app}/project/${id}`;
}

/** The product milestones sent to PostHog. They say which step happened, never what anyone wrote. */
export const EVENTS = [
  "landing_preview_completed", "signup_completed", "cv_saved", "hunt_prepare_completed",
  "hunt_adapt_completed", "answer_verified", "referral_imported", "application_marked_applied",
  "share_opened", "share_saved", "tutorial_opened", "match_score_drift",
] as const;
export type AnalyticsEvent = (typeof EVENTS)[number];
/** Event details: short labels and counts only. */
export type EventProps = Record<string, string | number | boolean>;

/**
 * Is this sign-in the account's first? Google or LinkedIn: the account was made in the last hour.
 * Email: the address was confirmed in the last hour, because people often click the confirmation
 * link hours or days after signing up, and those sign-ups were not counted before.
 */
export function isNewSignUp(user: { created_at: string; email_confirmed_at?: string | null }, via: string, now = Date.now()) {
  const at = via === "email" ? user.email_confirmed_at : user.created_at;
  if (!at) return false;
  const age = now - new Date(at).getTime();
  return age >= -60_000 && age < 60 * 60 * 1000;
}

/**
 * Pages never recorded: signing in and resetting a password (as the privacy notice says), and
 * the account and admin pages. Page views there are still counted.
 */
const NOT_RECORDED = ["/login", "/forgot-password", "/reset-password", "/auth", "/join", "/invite", "/account", "/admin", "/extension"];
export const recordingAllowed = (path: string) =>
  !NOT_RECORDED.some((p) => path === p || path.startsWith(p + "/") || path.startsWith(p + "?"));

/** Global Privacy Control or Do Not Track: nothing is sent at all. */
export const optedOut = (signals: { gpc?: unknown; dnt?: unknown }) =>
  signals.gpc === true || signals.gpc === "1" || signals.dnt === "1" || signals.dnt === "yes";

/** Google Analytics for the website: its measurement id, or null when it is not set or is not a GA4 id. */
export function gaId(): string | null {
  const id = process.env.NEXT_PUBLIC_GA_ID?.trim();
  return id && /^G-[A-Z0-9]{4,20}$/.test(id) ? id : null;
}

/**
 * The page as Google Analytics sees it: the path only, never the query or #fragment (which can hold
 * sign-in codes, search words or shared job text), and with ids and invite codes replaced by a
 * placeholder, so an invite code never leaves the browser and pages group together in reports.
 */
const GA_PATHS: [RegExp, string][] = [
  [/^\/invite\/[^/]+/, "/invite/[code]"],
  [/^\/r\/[^/]+/, "/r/[code]"],
  [/^\/join\/[^/]+/, "/join/[group]"],
  [/^\/contacts\/[^/]+/, "/contacts/[id]"],
  [/^\/jobs\/[^/]+\/documents\/[^/]+/, "/jobs/[id]/documents/[docId]"],
  [/^\/jobs\/(?!new(?:\/|$))[^/]+/, "/jobs/[id]"],
];
export function gaPath(path: string): string {
  const bare = path.split(/[?#]/)[0] || "/";
  for (const [re, to] of GA_PATHS) if (re.test(bare)) return bare.replace(re, to);
  return bare;
}

/** Admin and test accounts are left out of Google Analytics in this browser, as they are in PostHog. */
export const GA_OFF_FLAG = "jh-ga-off";
