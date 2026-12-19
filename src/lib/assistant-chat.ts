import { FOLLOW_UP_DAYS, mergeSteps, suggestions, type ActionType, type AssistantApp, type Remembered, type Suggestion, type WatchRole } from "@/lib/assistant";
import { addDays, todayInIndia } from "@/lib/dates";
import type { Match } from "@/lib/fit/match";
import type { NextStep } from "@/lib/next-steps";
import { buildDraft } from "@/lib/prep/drafts";
import { emptyProfile } from "@/lib/profile";
import { buildReferralAsk, companyKey, employerKey, toStrength, type GraphContact } from "@/lib/referrals";
import { STAGE_LABEL, type Stage } from "@/lib/services/types";

/**
 * Ask Job Hunter's rules: what a message is asking for, and the answer worked out from the
 * candidate's own board, with no AI and no cost. The service (services/assistant-chat.ts) reads the
 * data and saves the conversation; the channels (web, Telegram, later WhatsApp) only show it.
 */

export const CHANNELS = ["web", "telegram", "whatsapp"] as const;
export type Channel = (typeof CHANNELS)[number];

export type Intent =
  | { kind: "help" }
  | { kind: "brief" }
  | { kind: "stalled" }
  | { kind: "watchlist" }
  | { kind: "jobs_at"; company: string }
  | { kind: "contacts_at"; company: string };
export type IntentLabel = Intent["kind"] | "ai" | "none";

/** One thing in a reply, with the page it belongs to. `href` is a path on Job Hunter. */
export type Card =
  | { kind: "step"; title: string; detail: string; href: string; urgent?: boolean; draft?: string }
  | { kind: "job"; title: string; company: string; detail: string; href: string }
  | { kind: "contact"; name: string; detail: string; href: string; draft?: string };

export type AssistantReply = { replyText: string; cards: Card[]; intentMatched: IntentLabel; quickReplies: string[] };

/** The four shortcuts, on every channel. The last one needs a company, so the web fills it in to finish. */
export const QUICK_REPLIES = ["What's due today?", "What's stalled?", "My watchlist", "Who do I know at "];
export const quickReplies = () => QUICK_REPLIES.map((q) => q.trimEnd());

/** At most this many cards in one reply; the rest are a link away. */
export const CARDS_MAX = 5;
export const TEXT_MAX = 500;

// ---------- reading the message ----------

const clean = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
/** "Razorpay?" or "razorpay right now please" → "Razorpay". */
function companyFrom(raw: string): string {
  return raw.replace(/[?!.]+$/g, "").replace(/\b(right now|now|please|pls|today|currently)\b/gi, "").replace(/\s+/g, " ").trim().slice(0, 80);
}

const CONTACTS = /^(?:who (?:do i|i) know|do i know (?:anyone|someone|anybody)|(?:any |my )?(?:contacts?|people|connections?|referr(?:er|al)s?)|anyone i know|someone i know|who can refer me)\s+(?:at|in|from)\s+(.+)$/i;
const CONTACTS_BARE = /^(?:who (?:do i|i) know(?: at)?|contacts at|people at)\??$/i;
const JOBS = /^(?:(?:(?:any|new|open|my)\s+)*(?:jobs?|roles?|openings?|postings?|positions?|vacanc(?:y|ies))|what(?:'s| is) open)\s+(?:at|in|with)\s+(.+)$/i;
const HELP = /^(?:\/?help|\/?start|hi|hello|hey|menu|what can you do\??)$/i;
const BRIEF = /\b(today|brief(?:ing)?|due|agenda|to ?do|next steps?|what should i do|what(?:'s| is) next|needs? (?:my )?attention|morning|summary|catch me up)\b/i;
const STALLED = /\b(stall(?:ed)?|stuck|follow[- ]?ups?|chase|overdue|ghost(?:ed)?|no (?:reply|response)|waiting)\b/i;
const WATCH = /\b(watch ?list|watched|watching)\b/i;

/** The rule a message asks for, or null when none fits (then the AI may answer). */
export function parseIntent(text: string): Intent | null {
  const t = text.replace(/[’`]/g, "'").replace(/\s+/g, " ").trim().replace(/^\/(\w+)(?:@\w+)?/, "$1");
  if (!t) return { kind: "help" };
  if (HELP.test(t)) return { kind: "help" };
  const c = CONTACTS.exec(t);
  if (c) return { kind: "contacts_at", company: companyFrom(c[1]) };
  if (CONTACTS_BARE.test(t)) return { kind: "contacts_at", company: "" };
  const j = JOBS.exec(t);
  if (j) return { kind: "jobs_at", company: companyFrom(j[1]) };
  if (WATCH.test(t)) return { kind: "watchlist" };
  if (STALLED.test(t)) return { kind: "stalled" };
  if (BRIEF.test(t)) return { kind: "brief" };
  return null;
}

/** The key the database matches employers by: "Google India Pvt Ltd" and "Google" meet. */
export const employerOf = (company: string) => employerKey(companyKey(company));

// ---------- the candidate's data, as the database returns it ----------

type JobRef = { id: string; title: string; company: string };
export type SnapshotApp = {
  id: string; stage: Stage; stage_changed_at: string; follow_up_from: string;
  /** Missing from snapshots taken before migration 20270102100000. */
  follow_up_due_on?: string;
  next_action: string | null; next_action_due: string | null;
  interview_at: string | null; awaiting_confirmation: boolean; job: JobRef; follow_ups: number; contacts: number; drafts: number; approved: number;
};
export type Snapshot = {
  today: string;
  apps: SnapshotApp[];
  stage_counts: Partial<Record<Stage, number>>;
  tasks: { id: string; title: string; due_on: string; job: JobRef | null }[];
  watchlist: string[];
  watch_roles: { id: string; title: string; company: string; match: Match | null; first_seen_at: string }[];
  remembered: Remembered[];
};
export type CompanyFacts = {
  watched: boolean;
  contacts: { id: string; name: string; title: string; company: string; how_we_know: string; strength: number }[];
  applications: { id: string; stage: Stage; job: JobRef }[];
  postings: { id: string; title: string; company: string; url: string; level: string | null }[];
};

const asArray = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
/** Whatever the database sent, as a snapshot the rules can use (missing parts are empty). */
export function readSnapshot(v: unknown): Snapshot {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    today: typeof o.today === "string" ? o.today : new Date().toISOString().slice(0, 10),
    apps: asArray<SnapshotApp>(o.apps),
    stage_counts: (o.stage_counts && typeof o.stage_counts === "object" ? o.stage_counts : {}) as Snapshot["stage_counts"],
    tasks: asArray(o.tasks),
    watchlist: asArray<string>(o.watchlist),
    watch_roles: asArray(o.watch_roles),
    remembered: asArray(o.remembered),
  };
}
export function readCompany(v: unknown): CompanyFacts {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { watched: o.watched === true, contacts: asArray(o.contacts), applications: asArray(o.applications), postings: asArray(o.postings) };
}

// ---------- the dashboard's list, from a snapshot ----------

/**
 * Everything the dashboard lists under Today, from the same rules: urgent suggestions, then dated
 * tasks and actions, drafts to check and applications to send, then the other suggestions.
 * (Referral rows are left out here; they need the candidate's whole network.)
 */
export function briefSteps(s: Snapshot, now = new Date()): (NextStep | Suggestion)[] {
  const apps: AssistantApp[] = s.apps.filter((a) => ["preparing", "applied", "interviewing"].includes(a.stage)).map((a) => ({
    id: a.id, stage: a.stage, follow_up_from: a.follow_up_from, follow_up_due_on: a.follow_up_due_on ?? addDays(todayInIndia(new Date(a.follow_up_from)), FOLLOW_UP_DAYS), stage_changed_at: a.stage_changed_at, next_action_due: a.next_action_due,
    interview_at: a.interview_at, awaiting_confirmation: a.awaiting_confirmation, job: a.job,
    followUps: a.follow_ups, contacts: a.contacts, drafts: a.drafts, approved: a.approved,
  }));
  const roles: WatchRole[] = s.watch_roles.map((r) => ({ foundId: r.id, title: r.title, company: r.company, match: r.match, first_seen_at: r.first_seen_at }));
  const sugg = suggestions(apps, roles, s.remembered, now, s.today);
  const jobOf = (j: JobRef) => `${j.title}, ${j.company}`;
  const dated = [
    ...s.tasks.map((t) => ({ on: t.due_on, step: { id: `task-${t.id}`, what: t.title, about: t.job ? jobOf(t.job) : "Task", action: "Open tasks", href: "/tasks", overdue: t.due_on < s.today } })),
    ...s.apps.filter((a) => a.next_action && a.next_action_due && a.next_action_due <= s.today).map((a) => ({ on: a.next_action_due!, step: {
      id: `action-${a.id}`, what: a.next_action!, about: jobOf(a.job), action: "Open job", href: `/jobs/${a.job.id}`, overdue: a.next_action_due! < s.today,
    } })),
  ].sort((a, b) => a.on.localeCompare(b.on)).map((d) => d.step);
  const ready = s.apps.filter((a) => a.stage === "preparing");
  const review = (a: SnapshotApp) => `/hunt?view=ready&job=${a.job.id}`;
  const next: NextStep[] = [
    ...dated,
    ...ready.filter((a) => a.drafts > 0).map((a) => ({ id: `review-${a.id}`, what: a.drafts === 1 ? "Check 1 draft" : `Check ${a.drafts} drafts`, about: jobOf(a.job), action: "Review", href: review(a) })),
    ...ready.filter((a) => a.drafts === 0 && a.approved > 0 && !a.awaiting_confirmation).map((a) => ({ id: `apply-${a.id}`, what: "Apply on the employer's site", about: jobOf(a.job), action: "Open", href: review(a) })),
  ];
  return mergeSteps(next, sugg);
}

/** How many things need the candidate now: the number on the launcher. */
export const attentionCount = (s: Snapshot, now = new Date()) => briefSteps(s, now).length;

// ---------- answers ----------

const DRAFT_TYPES: Partial<Record<ActionType, "follow_up" | "thank_you">> = { follow_up: "follow_up", thank_you: "thank_you" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A message for the candidate to fill in and send: from the templates, with [gaps], no AI. */
function draftFor(step: NextStep | Suggestion): string | undefined {
  if (!("type" in step) || !step.job) return undefined;
  const kind = DRAFT_TYPES[step.type];
  if (!kind) return undefined;
  const d = buildDraft(kind, emptyProfile(), step.job);
  return `Subject: ${d.subject}\n\n${d.body}`;
}

function stepCard(step: NextStep | Suggestion): Card {
  const urgent = "priority" in step ? step.priority === "urgent" : !!step.overdue;
  const reason = "reason" in step ? ` ${step.reason}` : "";
  return { kind: "step", title: step.what, detail: `${step.about}.${reason}`.slice(0, 300), href: step.href, urgent: urgent || undefined, draft: draftFor(step) };
}

const more = (n: number, where: string) => (n > CARDS_MAX ? ` Showing ${CARDS_MAX}; the rest are on ${where}.` : "");
const reply = (intent: IntentLabel, replyText: string, cards: Card[] = []): AssistantReply => ({ replyText, cards, intentMatched: intent, quickReplies: quickReplies() });

export const HELP_TEXT = "Ask me what's due today, what's stalled, about your watchlist, jobs at a company, or who you know at a company.";
export const helpReply = (intent: IntentLabel = "help") => reply(intent, HELP_TEXT);
/** When nothing matched and the AI cannot answer: the shortcuts, never an error. */
export const shortcutsReply = () => reply("none", `I can't answer that one yet. ${HELP_TEXT}`);

export function briefReply(s: Snapshot, now = new Date()): AssistantReply {
  const steps = briefSteps(s, now);
  if (steps.length === 0) return reply("brief", "Nothing needs you today. Hunt has your matches when you want more to apply to.", [
    { kind: "step", title: "Open Hunt", detail: "Your matched jobs.", href: "/hunt" },
  ]);
  const head = `${plural(steps.length, "thing needs", "things need")} you today.${more(steps.length, "your dashboard")}`;
  return reply("brief", head, steps.slice(0, CARDS_MAX).map(stepCard));
}

const STALLED_TYPES: ActionType[] = ["stalled_ready", "follow_up", "find_contact", "ghosted"];
export function stalledReply(s: Snapshot, now = new Date()): AssistantReply {
  const steps = briefSteps(s, now).filter((x): x is Suggestion => "type" in x && STALLED_TYPES.includes(x.type));
  if (steps.length === 0) return reply("stalled", "Nothing is stalled. No card has sat in Ready for 3 days, and no follow-up is overdue.");
  const ready = steps.filter((x) => x.type === "stalled_ready").length;
  const parts = [ready && `${plural(ready, "card")} in Ready for 3 days or more`, steps.length - ready && `${plural(steps.length - ready, "application")} due a follow-up`].filter(Boolean);
  return reply("stalled", `${parts.join(", and ")}.${more(steps.length, "your dashboard")}`, steps.slice(0, CARDS_MAX).map(stepCard));
}

export function watchlistReply(s: Snapshot, now = new Date()): AssistantReply {
  if (s.watchlist.length === 0) return reply("watchlist", "Your watchlist is empty. Add companies on your dashboard and I'll tell you when they post a role that fits.", [
    { kind: "step", title: "Add companies", detail: "Watchlist, on your dashboard.", href: "/dashboard#watch-h" },
  ]);
  const roles = briefSteps(s, now).filter((x): x is Suggestion => "type" in x && x.type === "watchlist_role");
  const names = s.watchlist.slice(0, 10).join(", ") + (s.watchlist.length > 10 ? ` and ${s.watchlist.length - 10} more` : "");
  const head = roles.length
    ? `${plural(roles.length, "new role")} at companies you watch this week. Watching: ${names}.`
    : `No new roles that fit at your companies this week. Watching: ${names}.`;
  return reply("watchlist", head, roles.slice(0, CARDS_MAX).map(stepCard));
}

const ask = (intent: "jobs_at" | "contacts_at") => reply(intent, intent === "jobs_at" ? "Which company? Try \"jobs at Razorpay\"." : "Which company? Try \"who do I know at Razorpay\".");

export function jobsAtReply(company: string, f: CompanyFacts | null): AssistantReply {
  if (!company || !f) return ask("jobs_at");
  const cards: Card[] = [
    ...f.applications.map((a): Card => ({ kind: "job", title: a.job.title, company: a.job.company, detail: `On your board: ${STAGE_LABEL[a.stage] ?? a.stage}.`, href: `/jobs/${a.job.id}` })),
    ...f.postings.map((p): Card => ({ kind: "job", title: p.title, company: p.company, detail: p.level === "meets" ? "New posting. Fits your preferences." : p.level === "partly" ? "New posting. Partly fits." : "New posting.", href: `/hunt#match-${p.id}` })),
  ];
  if (cards.length === 0) {
    return reply("jobs_at", `Nothing at ${company} on your board or in your matches.${f.watched ? " It's on your watchlist, so I'll tell you when a role that fits appears." : " Add it to your watchlist and I'll tell you when a role that fits appears."}`);
  }
  const head = [f.applications.length && `${plural(f.applications.length, "job")} on your board`, f.postings.length && `${plural(f.postings.length, "open posting")}`].filter(Boolean).join(" and ");
  return reply("jobs_at", `At ${company}: ${head}.${more(cards.length, "Hunt")}`, cards.slice(0, CARDS_MAX));
}

export function contactsAtReply(company: string, f: CompanyFacts | null): AssistantReply {
  if (!company || !f) return ask("contacts_at");
  if (f.contacts.length === 0) return reply("contacts_at", `You have no contacts at ${company} in Job Hunter. Import your LinkedIn connections on Referrals to find warm paths.`, [
    { kind: "step", title: "Open Referrals", detail: "Import connections or add someone you know.", href: "/contacts" },
  ]);
  // The role for the request: the job on their board there that is furthest from applied, else a gap.
  const job = f.applications.find((a) => a.stage === "saved" || a.stage === "preparing")?.job ?? f.applications[0]?.job;
  const cards = f.contacts.slice(0, CARDS_MAX).map((c): Card => {
    const contact: Pick<GraphContact, "name" | "how_we_know" | "strength"> = { name: c.name, how_we_know: c.how_we_know ?? "", strength: toStrength(c.strength) };
    const d = buildReferralAsk(contact, { title: job?.title ?? "[role]", company: job?.company ?? c.company ?? company, roleId: null, url: null }, null, "linkedin");
    return { kind: "contact", name: c.name, detail: [c.title, c.company].filter(Boolean).join(", ") || company, href: "/contacts", draft: d.body };
  });
  return reply("contacts_at", `You know ${plural(f.contacts.length, "person", "people")} at ${company}${job ? `, where you have ${job.title} on your board` : ""}.${more(f.contacts.length, "Referrals")}`, cards);
}

// ---------- the AI's part ----------

/**
 * What the AI is told about the candidate: counts, job titles and companies, and today's list.
 * Never a CV, contact, note or message.
 */
export function pipelineSummary(s: Snapshot, now = new Date()): string {
  const counts = Object.entries(s.stage_counts).filter(([, n]) => n).map(([k, n]) => `${STAGE_LABEL[k as Stage] ?? k}: ${n}`).join(", ");
  const active = s.apps.slice(0, 10).map((a) => `- ${a.job.title}, ${a.job.company} (${STAGE_LABEL[a.stage] ?? a.stage})`).join("\n");
  const due = briefSteps(s, now).slice(0, 5).map((x) => `- ${x.what}: ${x.about}`).join("\n");
  return [
    `Today (India): ${s.today}`,
    `Applications by stage: ${counts || "none yet"}`,
    active && `Most recent applications:\n${active}`,
    due && `Due today:\n${due}`,
    s.watchlist.length ? `Watchlist: ${s.watchlist.slice(0, 10).join(", ")}` : "",
  ].filter(Boolean).join("\n").slice(0, 3000);
}

export const AI_SYSTEM_PROMPT = [
  "You are Ask Job Hunter, the assistant inside Job Hunter, a job-search app for candidates in India.",
  "Answer the candidate's question about their job search in at most 80 words, in plain, friendly British English.",
  "Use only the pipeline summary you are given and general job-search knowledge. Never invent jobs, people, dates or numbers.",
  "If the question is not about their job search, or the summary cannot answer it, say so in one sentence.",
  "No em dashes, no hype, no emoji, no markdown.",
  'Reply with JSON only: {"reply": "..."}',
].join(" ");

export const aiUserPrompt = (summary: string, text: string) => `Pipeline summary:\n${summary}\n\nQuestion:\n${text.slice(0, TEXT_MAX)}`;

/** The AI's answer from its JSON reply, tidied to the house style, or null when unusable. */
export function readAiReply(raw: string): string | null {
  let text: unknown;
  try {
    text = (JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, "")) as { reply?: unknown }).reply;
  } catch {
    return null;
  }
  if (typeof text !== "string" || !text.trim()) return null;
  return text.replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, 800);
}

/** An unanswered question as a label only, for learning what to add: its rough shape, never its words. */
export function unmatchedLabel(text: string): string {
  const t = clean(text);
  if (/\b(cv|resume|résumé)\b/.test(t)) return "cv";
  if (/\b(salary|pay|ctc|lpa|offer)\b/.test(t)) return "pay";
  if (/\b(interview|prep|prepare)\b/.test(t)) return "interview";
  if (/\b(apply|application|applied)\b/.test(t)) return "applications";
  return t.endsWith("?") ? "question" : "other";
}
