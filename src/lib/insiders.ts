/**
 * Job Hunter Insiders and friend invites: pure helpers shared by Settings, the invite route and
 * sign-up (migration 20270106100000_referrals_insiders.sql).
 */

/** The wording an Insider agrees to. Changing it means a new consent_version in the database. */
export const INSIDER_CONSENT =
  "I agree that Job Hunter may contact me by email, phone or WhatsApp to ask for feedback about the product. I can leave Insiders at any time, and my number is then deleted.";

/** The browser keeps a friend's invite code from /r/<code> until sign-up uses it. */
export const FRIEND_COOKIE = "jh_friend";
export const FRIEND_COOKIE_DAYS = 30;

/** A friend invite code: 8 lower case letters and digits. Empty means none. */
export function normaliseFriendCode(value: unknown): string {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[a-z0-9]{8}$/.test(v) ? v : "";
}

/**
 * A WhatsApp number in international form (+919876543210), or null when it cannot be one.
 * An Indian mobile can be typed as 10 digits, with a leading 0, or with 91; any other country
 * needs its + and code.
 */
export function normaliseWhatsApp(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let v = raw.trim().replace(/[\s().-]/g, "");
  if (v.startsWith("00")) v = "+" + v.slice(2);
  if (v.startsWith("+")) {
    const d = v.slice(1);
    if (!/^[1-9]\d{7,14}$/.test(d)) return null;
    if (d.startsWith("91") && !/^91[6-9]\d{9}$/.test(d)) return null;
    return "+" + d;
  }
  if (/^[6-9]\d{9}$/.test(v)) return "+91" + v;
  if (/^0[6-9]\d{9}$/.test(v)) return "+91" + v.slice(1);
  if (/^91[6-9]\d{9}$/.test(v)) return "+" + v;
  return null;
}

/** "+91 98765 43210" for an Indian number, the plain international form for any other. */
export function showWhatsApp(n: string): string {
  const m = n.match(/^\+91(\d{5})(\d{5})$/);
  return m ? `+91 ${m[1]} ${m[2]}` : n;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** A contact email, lower case, or null. */
export function normaliseContactEmail(raw: unknown): string | null {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return v.length >= 3 && v.length <= 254 && EMAIL_RE.test(v) ? v : null;
}

/** The message a candidate shares with a friend, with their link. */
export function inviteMessage(link: string, runs: number): string {
  return `I use Job Hunter to find jobs that fit my profile and prepare my CV and cover note for each one. Sign up with my link and we both get ${runs} extra AI runs once you approve your profile: ${link}`;
}
