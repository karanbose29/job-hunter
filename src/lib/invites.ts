/**
 * Beta invites: personal invites sent by email from /admin (one use each) and managed group links
 * (/join/<group>). Pure helpers, shared by /admin, the invite routes and sign-up.
 */

/** The browser keeps the invite code from the link it opened, until sign-up uses it. */
export const INVITE_COOKIE = "jh_invite";
export const INVITE_COOKIE_DAYS = 30;
export const INVITE_DAYS = 30;
export const MAX_EMAILS = 100;
export const MAX_INVITE_RUNS = 20;
export const MAX_INVITE_CV = 5;
export const MAX_GROUP_USES = 1000;
export const INVITE_DEFAULTS = { runs: 5, cv: 1, uses: 50 } as const;

/** An invite code or group name: lower case letters, digits and hyphens. Empty means none. */
export function normaliseInviteCode(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9-]{1,60}$/.test(value.trim().toLowerCase()) ? value.trim().toLowerCase() : "";
}

/** A group name as typed on /admin ("PM Jobs Bengaluru") as it appears in its link ("pm-jobs-bengaluru"). */
export function groupSlug(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 60);
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Emails pasted on /admin, one per line or separated by commas, spaces or semicolons. */
export function parseEmails(text: unknown): { emails: string[]; bad: string[]; tooMany: boolean } {
  const all = String(text ?? "").split(/[\s,;]+/).map((e) => e.trim().replace(/^<|>$/g, "").toLowerCase()).filter(Boolean);
  const unique = [...new Set(all)];
  const emails = unique.filter((e) => EMAIL_RE.test(e) && e.length <= 254);
  return { emails: emails.slice(0, MAX_EMAILS), bad: unique.filter((e) => !emails.includes(e)), tooMany: emails.length > MAX_EMAILS };
}

/** A whole number in [0, max], or null. Empty means `fallback`. */
export function parseCount(value: unknown, max: number, fallback: number, min = 0): number | null {
  const s = String(value ?? "").trim();
  if (s === "") return fallback;
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

export const personalLink = (origin: string, code: string) => `${origin}/invite/${code}`;
export const groupLink = (origin: string, group: string) => `${origin}/join/${group}`;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What an invite adds to the new account, in words: "5 extra Prepare runs and 1 extra CV build". */
export function bonusWords(runs: number, cv: number): string {
  const parts = [runs > 0 ? `${plural(runs, "extra Prepare run")}` : "", cv > 0 ? `${plural(cv, "extra CV build")}` : ""].filter(Boolean);
  return parts.join(" and ");
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** First names sent with the emails (a JSON object, email to name), with anything odd dropped. */
export function parseNames(raw: unknown): Record<string, string> {
  try {
    const o = JSON.parse(String(raw ?? "{}"));
    if (!o || typeof o !== "object" || Array.isArray(o)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && v.trim().length <= 40 && /^\p{L}[\p{L}\p{M} .'-]*$/u.test(v.trim())) out[k.trim().toLowerCase()] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

/** The invite email. Plain words, one link, and what happens to the address. */
export function inviteEmail(o: { url: string; runs: number; cv: number; expires: Date; firstName?: string | null }) {
  const until = o.expires.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  const bonus = bonusWords(o.runs, o.cv);
  const hi = o.firstName ? `Hi ${o.firstName},` : "";
  const kept = o.firstName ? "your name and address" : "your address";
  const lines = [
    ...(hi ? [hi, ""] : []),
    "You're invited to the Job Hunter beta.",
    "",
    "Job Hunter shows which open roles fit your CV, drafts a tailored CV and cover note for each, and keeps track of your applications. You check every word before anything is used.",
    "",
    ...(bonus ? [`Your invite adds ${bonus} to your account.`, ""] : []),
    `Join here: ${o.url}`,
    "",
    `The link works once, until ${until}. You can sign up with email, Google or LinkedIn.`,
    "",
    `Not expecting this? Ignore this email. We keep ${kept} only to send this invite and delete ${o.firstName ? "them" : "it"} within 30 days if you don't join.`,
    "",
    "Job Hunter",
  ];
  const text = lines.join("\n");
  const p = (s: string) => `<p style="margin:0 0 14px">${s}</p>`;
  const html = `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:520px">
${hi ? p(escapeHtml(hi)) : ""}
${p("You're invited to the Job Hunter beta.")}
${p("Job Hunter shows which open roles fit your CV, drafts a tailored CV and cover note for each, and keeps track of your applications. You check every word before anything is used.")}
${bonus ? p(`Your invite adds ${escapeHtml(bonus)} to your account.`) : ""}
${p(`<a href="${escapeHtml(o.url)}" style="display:inline-block;background:#1a1a1a;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Join the beta</a>`)}
${p(`The link works once, until ${escapeHtml(until)}. You can sign up with email, Google or LinkedIn.`)}
${p(`If the button does not work, open this link: <a href="${escapeHtml(o.url)}">${escapeHtml(o.url)}</a>`)}
<p style="margin:0 0 14px;color:#555;font-size:13px">Not expecting this? Ignore this email. We keep ${kept} only to send this invite and delete ${o.firstName ? "them" : "it"} within 30 days if you don't join.</p>
</div>`;
  return { subject: "Your invite to the Job Hunter beta", text, html };
}

export type InviteResult = { email: string; status: "sent" | "failed" | "not_sent" | "has_account" | "bad_email" };

/** The message /admin shows after sending: counts per outcome, in plain words. */
export function inviteSummary(results: InviteResult[], extraBad = 0, dailyLimit = false): string {
  const n = (s: InviteResult["status"]) => results.filter((r) => r.status === s).length;
  const parts = [
    n("sent") ? `Sent ${plural(n("sent"), "invite")}.` : "",
    n("not_sent") ? `Made ${plural(n("not_sent"), "invite")} but could not email ${n("not_sent") === 1 ? "it" : "them"}: email is not set up. Copy the ${n("not_sent") === 1 ? "link" : "links"} below.` : "",
    n("failed") ? (dailyLimit
      ? `${plural(n("failed"), "email")} not sent: Resend's free plan sends 100 emails a day, and today's are used. Copy the ${n("failed") === 1 ? "link" : "links"} below, or send again tomorrow (the same ${n("failed") === 1 ? "invite is" : "invites are"} reused).`
      : `${plural(n("failed"), "email")} failed to send. Copy the ${n("failed") === 1 ? "link" : "links"} below or try again later.`) : "",
    n("has_account") ? `Skipped ${plural(n("has_account"), "address", "addresses")} that already ${n("has_account") === 1 ? "has an account" : "have accounts"}.` : "",
    n("bad_email") + extraBad ? `Skipped ${plural(n("bad_email") + extraBad, "entry", "entries")} that ${n("bad_email") + extraBad === 1 ? "is not an email address" : "are not email addresses"}.` : "",
  ];
  return parts.filter(Boolean).join(" ") || "No invites made.";
}

/** Invite states as /admin shows them. */
export const INVITE_STATES = { pending: "Not used yet", joined: "Joined", revoked: "Revoked", expired: "Expired" } as const;
export const EMAIL_STATES = { sent: "Emailed", failed: "Email failed", not_sent: "Not emailed" } as const;

export type GroupLinkRow = { id: string; code: string; bonus_runs: number; bonus_cv: number; max_uses: number; uses: number; active: boolean; created_at: string; last_used_at: string | null };
export type PersonalInviteRow = {
  id: string; code: string; email: string | null; first_name?: string | null; group: string | null; bonus_runs: number; bonus_cv: number;
  state: keyof typeof INVITE_STATES; email_status: keyof typeof EMAIL_STATES | null; created_at: string; expires_at: string | null; used_at: string | null;
};

/** The Invites tab's data from admin_list_invites, with anything malformed dropped. */
export function readInvites(raw: unknown): { groups: GroupLinkRow[]; personal: PersonalInviteRow[] } {
  const o = (raw ?? {}) as { groups?: unknown; personal?: unknown };
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string") : []);
  return { groups: arr(o.groups) as GroupLinkRow[], personal: (arr(o.personal) as PersonalInviteRow[]).filter((p) => p.state in INVITE_STATES) };
}
