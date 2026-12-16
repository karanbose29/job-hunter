import "server-only";

/**
 * Beta join links (migration 20261225100000_beta_credits.sql). /join/<group> keeps the group's
 * name in a cookie, so it reaches the new account whichever way the person signs up: email sign-ups
 * carry it in their metadata, and /auth/confirm hands it over for Google and LinkedIn.
 */

export const JOIN_COOKIE = "jh_join";
export const JOIN_COOKIE_DAYS = 30;

/** A group name from a /join link: lower case letters, digits and hyphens. Empty means none. */
export function normaliseJoinSource(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60) : "";
}

/** The group a /join link kept in the cookie, or "" for none or anything malformed. */
export const readJoinCookie = (value: string | undefined) => normaliseJoinSource(value);
