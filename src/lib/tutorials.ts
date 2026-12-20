/**
 * The short video tutorials behind the play icon next to each page title. Each video is Karan
 * narrating that page, with captions burned in, served from public/tutorials. Track and Referrals
 * have no entry yet: their recordings show real people's details and are being redone.
 */
export type Tutorial = { label: string; src: string; poster: string; seconds: number };
export type TutorialPage = "dashboard" | "profile" | "jobs" | "hunt" | "alerts";

const video = (label: string, file: string, seconds: number): Tutorial =>
  ({ label, src: `/tutorials/${file}.mp4`, poster: `/tutorials/${file}.jpg`, seconds });

const GUIDE = video("Complete guide", "guide", 108);

export const TUTORIALS: Record<TutorialPage, { title: string; videos: Tutorial[] }> = {
  dashboard: { title: "How Job Hunter works", videos: [GUIDE] },
  profile: { title: "How your profile works", videos: [video("Profile", "profile", 58)] },
  jobs: { title: "How Jobs works", videos: [video("Jobs page", "jobs", 57), video("Chrome extension", "extension", 59)] },
  hunt: { title: "How Hunt works", videos: [video("Hunt", "hunt", 65)] },
  alerts: { title: "How job alerts work", videos: [video("Job alerts", "alerts", 60)] },
};

/** "1 min" or "2 min", rounded to the nearest minute and never below 1. */
export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
