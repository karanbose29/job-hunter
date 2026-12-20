/**
 * The short video tutorials behind the play icon next to each page title. Each video is Karan
 * narrating that page, with captions burned in, served from public/tutorials. Karan chose to show
 * the recordings as they are, unblurred.
 */
export type Tutorial = { label: string; src: string; poster: string; seconds: number };
export type TutorialPage = "dashboard" | "profile" | "jobs" | "hunt" | "alerts" | "track" | "referrals" | "settings";

const video = (label: string, file: string, seconds: number): Tutorial =>
  ({ label, src: `/tutorials/${file}.mp4`, poster: `/tutorials/${file}.jpg`, seconds });

/** The complete guide: the dashboard's first video, and "Watch the full guide" on every other page. */
export const GUIDE = video("Complete guide", "guide", 108);

export const TUTORIALS: Record<TutorialPage, { title: string; videos: Tutorial[] }> = {
  dashboard: { title: "How Job Hunter works", videos: [GUIDE, video("On your phone", "mobile", 56)] },
  profile: { title: "How your profile works", videos: [video("Profile", "profile", 58)] },
  jobs: { title: "How Jobs works", videos: [video("Jobs page", "jobs", 57), video("Chrome extension", "extension", 59)] },
  hunt: { title: "How Hunt works", videos: [video("Hunt", "hunt", 65)] },
  alerts: { title: "How job alerts work", videos: [video("Job alerts", "alerts", 60)] },
  track: { title: "How Track works", videos: [video("Track", "track", 67)] },
  referrals: { title: "How Referrals works", videos: [video("Referrals", "referrals", 57)] },
  settings: { title: "Your menu and settings", videos: [video("Your menu", "menu", 64)] },
};

/** "1 min" or "2 min", rounded to the nearest minute and never below 1. */
export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
