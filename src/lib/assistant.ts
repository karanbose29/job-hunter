import { matchBucket, BUCKET_LABEL } from "@/lib/fit/bucket";
import type { Match } from "@/lib/fit/match";
import type { NextStep } from "@/lib/next-steps";
import type { Application } from "@/lib/services/applications";
import type { GraphContact } from "@/lib/referrals";

/**
 * The dashboard's suggestions, worked out by rules from the board (no AI, no cost). Each has a key
 * naming what it is about and the moment it dates from, so a snoozed or dismissed suggestion stays
 * hidden until that moment moves on (a new follow-up clock, a new interview time).
 */
export const ACTION_TYPES = ["interview_date", "interview_prep", "thank_you", "follow_up", "find_contact", "ghosted", "stalled_ready", "watchlist_role", "referral_ask", "referral_checkin"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
/** Suggestions whose row can show a message draft, and which one. */
export const DRAFT_OF: Partial<Record<ActionType, "follow_up" | "thank_you">> = { follow_up: "follow_up", thank_you: "thank_you" };
export type Priority = "urgent" | "high" | "normal";

export type Suggestion = NextStep & {
  key: string; type: ActionType; priority: Priority; reason: string;
  applicationId?: string; foundJobId?: string;
  /** The job an application suggestion is about. */
  job?: { id: string; title: string; company: string };
  /** What "Done" means here, or null when there is nothing to mark done (only Snooze and Dismiss). */
  done: string | null;
  /** The moment it is about, for the urgent line ("Urgent · Fri, 18 Dec, 2:00 pm"). */
  when?: string;
  /** For a referral row: who to write to and about which role, for the message in the row. */
  ask?: ReferralRow;
};

/** A role as a referral message names it. */
export type AskRole = { title: string; company: string; roleId: string | null; url: string | null };
export type ReferralRow = { kind: "ask" | "checkin"; contact: GraphContact; role: AskRole; jobId: string; linkId?: string };

/**
 * A card before the candidate applies, with the people they know at its employer (from Referrals)
 * and the people already on the card.
 */
export type AskFact = {
  applicationId: string; stage: Application["stage"]; job: { id: string } & AskRole;
  known: GraphContact[];
  people: { contactId: string; status: string | null }[];
};
/** A referral request marked sent, waiting for an answer. `on` is when it was sent (YYYY-MM-DD). */
export type CheckFact = { linkId: string; applicationId: string; job: { id: string } & AskRole; contact: GraphContact; on: string };
export type ReferralFacts = { asks: AskFact[]; checks: CheckFact[] };

export type AssistantApp = Pick<Application, "id" | "stage" | "follow_up_from" | "follow_up_due_on" | "stage_changed_at" | "next_action_due" | "interview_at" | "awaiting_confirmation"> & {
  job: { id: string; title: string; company: string };
  /** Follow-ups recorded since the card reached its stage. */
  followUps: number;
  /** People linked to the application (recruiter, referrer...). */
  contacts: number;
  drafts: number;
  approved: number;
};
export type WatchRole = { foundId: string; title: string; company: string; match: Match | null; first_seen_at: string };
export type Remembered = { action_key: string; status: "snoozed" | "dismissed" | "completed"; snooze_until: string | null };

export const FOLLOW_UP_DAYS = 7;
/** After this many follow-ups with no reply recorded, suggest Ghosted instead of another. */
export const MAX_FOLLOW_UPS = 2;
export const STALLED_READY_DAYS = 3;
export const PREP_WINDOW_DAYS = 7;
export const THANK_YOU_HOURS = 24;
export const WATCH_NEW_DAYS = 7;
export const SNOOZE_DAYS = [3, 7] as const;
/** A referral request with no answer for this long gets a check-in row. */
export const CHECK_IN_DAYS = 7;
/** Asking for a referral is worth suggesting until the candidate applies. */
const ASK_STAGES = ["saved", "preparing"];
/** Someone at that company has already been asked about this job. */
const ASKED = ["asked", "agreed", "referred"];
export const DISMISS_REASONS = ["Already done", "Recruiter asked me to wait", "Not interested any more", "Not relevant"] as const;

const DAY = 864e5;
const ORDER: Record<Priority, number> = { urgent: 0, high: 1, normal: 2 };
const days = (ms: number) => Math.floor(ms / DAY);
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const jobOf = (a: AssistantApp) => `${a.job.title}, ${a.job.company}`;
const stamp = (iso: string) => new Date(iso).toISOString();
/** "Fri 19 Dec, 3:00 pm" in India's time. */
export const indiaTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** What the candidate's choice means for a suggestion now: still open, snoozed for a while, or put aside for good. */
type State = "open" | "snoozed" | "gone";
export function stateOf(key: string, remembered: Map<string, Remembered>, now: Date): State {
  const r = remembered.get(key);
  if (!r) return "open";
  if (r.status !== "snoozed") return "gone";
  return r.snooze_until && new Date(r.snooze_until) > now ? "snoozed" : "open";
}

/** The applications part, one card at a time. `today` is YYYY-MM-DD in India. */
function forApp(a: AssistantApp, now: Date, today: string, state: (key: string) => State): Suggestion[] {
  const t = now.getTime();
  const base = { about: jobOf(a), applicationId: a.id, job: a.job };
  const job = `/jobs/${a.job.id}`;

  if (a.stage === "interviewing") {
    if (!a.interview_at) {
      return [{ ...base, id: `interview_date-${a.id}`, key: `interview_date:${a.id}:${stamp(a.stage_changed_at)}`, type: "interview_date", priority: "normal",
        what: "Add your interview date", reason: "Then Job Hunter can remind you to prepare, and to send a thank-you note after.", action: "Add date", href: `${job}?tab=activity#interview`, done: null }];
    }
    const at = new Date(a.interview_at).getTime();
    if (at > t && at - t <= PREP_WINDOW_DAYS * DAY) {
      return [{ ...base, id: `interview_prep-${a.id}`, key: `interview_prep:${a.id}:${stamp(a.interview_at)}`, type: "interview_prep", priority: at - t <= 2 * DAY ? "urgent" : "high",
        what: "Prepare for your interview", reason: `Interview on ${indiaTime(a.interview_at)}.`, when: a.interview_at, action: "Open job", href: `${job}?tab=prepare`, done: "I've prepared" }];
    }
    if (at <= t && t - at <= THANK_YOU_HOURS * 3600e3) {
      return [{ ...base, id: `thank_you-${a.id}`, key: `thank_you:${a.id}:${stamp(a.interview_at)}`, type: "thank_you", priority: "urgent",
        when: a.interview_at, what: "Send a thank-you note", reason: "Your interview was today or yesterday. A draft from your profile is ready to edit.", action: "Open draft", href: `${job}?tab=prepare#messages`, done: "I've sent it" }];
    }
    return [];
  }

  if (a.stage === "applied") {
    const since = new Date(a.follow_up_from).getTime();
    // The card's follow-up date: 7 days after applying or the last follow-up, or the date the candidate chose.
    if (a.follow_up_due_on > today) return [];
    // A date the candidate set on the card (say, when the recruiter promised news) comes first.
    if (a.next_action_due && a.next_action_due > today) return [];
    const quiet = `${a.followUps ? "Followed up" : "Applied"} ${plural(days(t - since), "day")} ago. No response recorded in Job Hunter.`;
    const clock = stamp(a.follow_up_from);
    if (a.followUps >= MAX_FOLLOW_UPS) {
      return [{ ...base, id: `ghosted-${a.id}`, key: `ghosted:${a.id}:${clock}`, type: "ghosted", priority: "normal",
        what: "Move to Ghosted?", reason: `${plural(a.followUps, "follow-up")} sent, and no response recorded in Job Hunter.`, action: "Open job", href: `${job}?tab=activity#app-h`, done: null }];
    }
    const findKey = `find_contact:${a.id}:${clock}`;
    // Snoozing "find someone" puts off the follow-up too; dismissing it goes on to the follow-up.
    if (a.contacts === 0 && state(findKey) === "snoozed") return [];
    if (a.contacts === 0 && state(findKey) === "open") {
      return [{ ...base, id: `find_contact-${a.id}`, key: findKey, type: "find_contact", priority: "high",
        what: "Find someone to follow up with", reason: `${quiet} No recruiter or referrer is linked to this application yet.`, action: "Add a person", href: `${job}?tab=activity#people-h`, done: null }];
    }
    return [{ ...base, id: `follow_up-${a.id}`, key: `follow_up:${a.id}:${clock}`, type: "follow_up", priority: "high",
      what: "Follow up on your application", reason: quiet, action: "Open draft", href: `${job}?tab=prepare#messages`, done: "I've followed up" }];
  }

  if (a.stage === "preparing" && !a.awaiting_confirmation) {
    const waited = days(t - new Date(a.stage_changed_at).getTime());
    if (waited < STALLED_READY_DAYS) return [];
    const what = a.drafts > 0 ? `Check ${a.drafts === 1 ? "1 draft" : `${a.drafts} drafts`}` : a.approved > 0 ? "Apply on the employer's site" : "Prepare it, or close it";
    return [{ ...base, id: `stalled_ready-${a.id}`, key: `stalled_ready:${a.id}:${stamp(a.stage_changed_at)}`, type: "stalled_ready", priority: "normal",
      what, reason: `In Ready for ${plural(waited, "day")}.`, action: a.drafts > 0 ? "Review" : "Open", href: `/hunt?view=ready&job=${a.job.id}`, done: null }];
  }
  return [];
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/**
 * Referral rows. Ask: one per card before applying, naming the closest person the candidate knows
 * there who has not been asked or turned it down, while no one has been asked about it. Check in:
 * one per request marked sent a week or more ago and still only "Asked". Its key carries the date
 * it was sent, so a new request after a snooze or dismissal is a new suggestion.
 */
export function referralSuggestions(facts: ReferralFacts, today: string): Suggestion[] {
  const asks = facts.asks.flatMap((a): Suggestion[] => {
    if (!ASK_STAGES.includes(a.stage) || a.people.some((p) => ASKED.includes(p.status ?? ""))) return [];
    const out = new Set(a.people.filter((p) => p.status === "declined").map((p) => p.contactId));
    const c = a.known.filter((k) => !out.has(k.id)).sort((x, y) => y.strength - x.strength || x.name.localeCompare(y.name))[0];
    if (!c) return [];
    const how = c.how_we_know.trim().replace(/\s+/g, " ").replace(/[.!?]$/, "");
    return [{
      id: `referral_ask-${a.applicationId}`, key: `referral_ask:${a.applicationId}`, type: "referral_ask", priority: "normal",
      what: `Ask ${c.name} about this role`, about: `${a.job.title}, ${a.job.company}`,
      reason: `${firstName(c.name)} works at ${a.job.company}${how ? ` (${how.slice(0, 80)})` : ""}. No one there has been asked about this job yet.`,
      action: "Open Referrals", href: "/contacts", applicationId: a.applicationId, job: { id: a.job.id, title: a.job.title, company: a.job.company }, done: null,
      ask: { kind: "ask", contact: c, role: a.job, jobId: a.job.id },
    }];
  });
  const checks = facts.checks.flatMap((k): Suggestion[] => {
    const waited = days(Date.parse(`${today}T00:00:00Z`) - Date.parse(`${k.on}T00:00:00Z`));
    if (!(waited >= CHECK_IN_DAYS)) return [];
    return [{
      id: `referral_checkin-${k.linkId}`, key: `referral_checkin:${k.applicationId}:${k.on}`, type: "referral_checkin", priority: "normal",
      what: `Check in with ${k.contact.name}`, about: `${k.job.title}, ${k.job.company}`,
      reason: `You asked ${firstName(k.contact.name)} ${plural(waited, "day")} ago. No answer recorded in Job Hunter.`,
      action: "Open job", href: `/jobs/${k.job.id}?tab=activity#people-h`, applicationId: k.applicationId, job: { id: k.job.id, title: k.job.title, company: k.job.company }, done: null,
      ask: { kind: "checkin", contact: k.contact, role: k.job, jobId: k.job.id, linkId: k.linkId },
    }];
  });
  return [...asks, ...checks];
}

/** Among the less pressing rows, these go last: nothing is waiting on them. */
const LATER: ActionType[] = ["stalled_ready", "watchlist_role"];

/**
 * Every open suggestion, most pressing first: urgent, then high, then the rest (stalled cards and
 * watchlist roles last); within each, in the order the cards came. Snoozed, dismissed and done ones
 * are left out.
 */
export function suggestions(apps: AssistantApp[], watch: WatchRole[], remembered: Remembered[], now: Date, today: string, people: ReferralFacts = { asks: [], checks: [] }): Suggestion[] {
  const memory = new Map(remembered.map((r) => [r.action_key, r]));
  const state = (key: string) => stateOf(key, memory, now);
  const fresh = now.getTime() - WATCH_NEW_DAYS * DAY;
  const roles = watch.flatMap((w): Suggestion[] => {
    if (!w.match || new Date(w.first_seen_at).getTime() < fresh) return [];
    const bucket = matchBucket(w.match);
    if (bucket === "skip") return [];
    return [{ id: `watchlist_role-${w.foundId}`, key: `watchlist_role:${w.foundId}`, type: "watchlist_role", priority: bucket === "priority" ? "high" : "normal",
      what: `New role at ${w.company}`, about: w.title, reason: `On your watchlist. ${BUCKET_LABEL[bucket]}.`, action: "See match", href: `/hunt#match-${w.foundId}`, foundJobId: w.foundId, done: null }];
  });
  const later = (s: Suggestion) => (LATER.includes(s.type) ? 1 : 0);
  return [...apps.flatMap((a) => forApp(a, now, today, state)), ...referralSuggestions(people, today), ...roles]
    .filter((s) => state(s.key) === "open")
    .map((s, n) => ({ s, n }))
    .sort((x, y) => ORDER[x.s.priority] - ORDER[y.s.priority] || later(x.s) - later(y.s) || x.n - y.n)
    .map(({ s }) => s);
}

/** A key as the rules make it: the type, an id, and an optional moment. Used to check form input. */
export const ACTION_KEY = new RegExp(`^(${ACTION_TYPES.join("|")}):([0-9a-f-]{36})(?::([0-9TZ:.-]{1,40}))?$`, "i");

/**
 * The dashboard list: urgent suggestions, then nextSteps() (dated tasks and actions, drafts, applications
 * to send), then the other suggestions. Follow-ups and stalled Ready cards come from the suggestions
 * only, so nothing shows twice and a snoozed one does not come back through nextSteps().
 */
export function mergeSteps(next: NextStep[], sugg: Suggestion[]): (NextStep | Suggestion)[] {
  const stalled = new Set(sugg.filter((s) => s.type === "stalled_ready").map((s) => s.applicationId));
  const own = next.filter((s) => {
    const [kind, ...rest] = s.id.split("-");
    if (kind === "follow") return false;
    return !((kind === "review" || kind === "apply") && stalled.has(rest.join("-")));
  });
  return [...sugg.filter((s) => s.priority === "urgent"), ...own, ...sugg.filter((s) => s.priority !== "urgent")];
}

/**
 * The chips above the list. Today is everything open; the others pick out what is waiting on an
 * employer, what has stopped moving, and new roles at watched companies. Tasks and drafts to check
 * (from nextSteps) show under Today only.
 */
export const SHOWS = ["today", "waiting", "stalled", "watch"] as const;
export type Show = (typeof SHOWS)[number];
export const SHOW_LABEL: Record<Show, string> = { today: "Today", waiting: "Waiting for a reply", stalled: "Stalled", watch: "Watchlist" };
const SHOW_TYPES: Record<Exclude<Show, "today">, ActionType[]> = {
  waiting: ["follow_up", "find_contact", "ghosted", "referral_checkin"],
  stalled: ["stalled_ready", "ghosted"],
  watch: ["watchlist_role"],
};
export const readShow = (v: unknown): Show => (SHOWS as readonly string[]).includes(v as string) ? (v as Show) : "today";

export function inShow(step: NextStep | Suggestion, show: Show): boolean {
  if (show === "today") return true;
  return "type" in step && SHOW_TYPES[show].includes(step.type);
}
export const showCounts = (steps: (NextStep | Suggestion)[]) =>
  Object.fromEntries(SHOWS.map((v) => [v, steps.filter((s) => inShow(s, v)).length])) as Record<Show, number>;

/** The small line above an urgent row: "Urgent", with the interview time where there is one. */
export function urgentLine(step: NextStep | Suggestion): string | null {
  if ("priority" in step && step.priority === "urgent") return step.when ? `Urgent · ${indiaTime(step.when)}` : "Urgent";
  return step.overdue ? "Overdue" : null;
}

/** The Hunt pill: "3 things need you today · Prepare for your interview", or null when nothing is due. */
export function pillText(steps: (NextStep | Suggestion)[]): string | null {
  if (steps.length === 0) return null;
  const n = steps.length === 1 ? "1 thing needs" : `${steps.length} things need`;
  return `${n} you today · ${steps[0].what}`;
}

/** The rows, of those shown, that offer a draft: what the draft loader needs for each. */
export function draftRows(steps: (NextStep | Suggestion)[]) {
  return steps.flatMap((s) => {
    if (!("type" in s)) return [];
    const kind = DRAFT_OF[s.type];
    return kind && s.applicationId && s.job ? [{ key: s.key, applicationId: s.applicationId, kind, job: s.job }] : [];
  });
}

export type Shortcut = { label: string; href: string };
export const SHORTCUTS_MAX = 4;

/**
 * Shortcuts under the dashboard greeting, from what is due: at most four, and never one that only
 * repeats the first row of Needs your attention. `max` is how many rows that list shows.
 */
export function shortcuts(steps: (NextStep | Suggestion)[], hasMatches: boolean, max: number): Shortcut[] {
  const later = steps.slice(1, max);
  const firstOf = (t: ActionType) => later.find((s): s is Suggestion => "type" in s && s.type === t);
  const follow = firstOf("follow_up");
  const date = firstOf("interview_date");
  return [
    hasMatches && { label: "Prepare your best match", href: "/hunt" },
    follow && { label: "Draft a follow-up", href: `/dashboard?open=${encodeURIComponent(follow.id)}#row-${follow.id}` },
    date && { label: "Add your interview time", href: date.href },
    { label: "Add a job", href: "/jobs/new" },
  ].filter((x): x is Shortcut => !!x).slice(0, SHORTCUTS_MAX);
}
