/**
 * Session recording (PostHog) is on only when its project key is set. The privacy notice shows
 * its section, and drops "the only cookies keep you signed in", from the same check.
 */
export const sessionRecordingEnabled = () => Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY);
