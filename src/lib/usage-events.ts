/**
 * Everything usage measurement may say. An event is one of these names, and each detail one of the
 * listed words: there is no free text, so CV wording, job titles, names and emails cannot be sent.
 * Adding an event or detail here means updating the privacy notice too.
 */
export const PAGES = {
  home: /^\/$/, login: /^\/login$/, privacy: /^\/privacy$/, terms: /^\/terms$/,
  hunt: /^\/hunt$/, jobs_found: /^\/sources$/, track: /^\/track$/, profile: /^\/profile$/,
  job: /^\/jobs\/(?!new$)[^/]+$/, add_job: /^\/jobs\/new$/, answers: /^\/answers$/, contacts: /^\/contacts(?:\/[^/]+)?$/,
  tasks: /^\/tasks$/, alerts: /^\/alerts$/, settings: /^\/account$/,
} as const;
export type PageName = keyof typeof PAGES;
export const PAGE_NAMES = Object.keys(PAGES) as [PageName, ...PageName[]];
/** Pages anyone can open without an account. */
export const PUBLIC_PAGES: readonly PageName[] = ["home", "login", "privacy", "terms"];

/** The kind of page an address is, or null. Only this word is sent, never the address. */
export function pageName(pathname: string): PageName | null {
  return PAGE_NAMES.find((n) => PAGES[n].test(pathname)) ?? null;
}

export const EVENTS = {
  page_opened: { page: PAGE_NAMES },
  preview_tried: { result: ["read", "unreadable"] },
  account_created: { with: ["email", "google", "linkedin"] },
  cv_uploaded: { result: ["read", "unreadable"] },
  profile_approved: {},
  draft_prepared: { how: ["new", "adapted", "batch"], result: ["prepared", "by_hand", "limit", "needs_agreement", "ai_failed", "refused", "error"] },
  request_copied: {},
  reply_imported: {},
  draft_approved: { kind: ["cv", "letter"] },
  employer_site_opened: {},
  job_saved: { from: ["match", "by_hand"] },
  match_skipped: {},
  marked_applied: { from: ["hunt", "track", "extension"] },
} as const satisfies Record<string, Record<string, readonly string[]>>;
export type EventName = keyof typeof EVENTS;
export type EventDetails<E extends EventName> = { [K in keyof (typeof EVENTS)[E]]: (typeof EVENTS)[E][K] extends readonly (infer V)[] ? V : never };

/** The details that are on the list, whatever was passed in. */
export function allowedDetails(event: EventName, details: Record<string, unknown>): Record<string, string> {
  const spec: Record<string, readonly string[]> = EVENTS[event];
  return Object.fromEntries(Object.entries(spec).flatMap(([k, words]) => (words.includes(details[k] as string) ? [[k, details[k] as string]] : [])));
}
