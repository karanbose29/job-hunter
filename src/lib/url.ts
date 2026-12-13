/**
 * Validate an employer link before we store it or open it. We never fetch it on
 * the server; this only stops unsafe or meaningless links.
 */
export function safeEmployerUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: false, error: "Add the employer's application link." };
  if (value.length > 2000) return { ok: false, error: "That link is too long." };
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return { ok: false, error: "That is not a valid link. It should start with https://" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "Only http and https links are allowed." };
  if (u.username || u.password) return { ok: false, error: "Links with a username or password are not allowed." };
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const privateHost =
    host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
    !host.includes(".") ||
    /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
    host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80");
  if (privateHost) return { ok: false, error: "That link points to a private or local address." };
  return { ok: true, url: u.toString() };
}

const GOOGLE = /^(www\.)?google\.(com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/;
const TRACKING = /^(utm_.*|trk|trkinfo|trackingid|refid|gclid|fbclid|mc_cid|mc_eid)$/i;

/** The page a Google redirect (`google.com/url?url=…` or `?q=…`) points to; other links unchanged. */
export function unwrapRedirect(raw: string): string {
  let value = raw.trim();
  for (let i = 0; i < 3; i++) {
    let u: URL;
    try { u = new URL(value); } catch { return value; }
    if (!GOOGLE.test(u.hostname) || u.pathname !== "/url") return value;
    const target = u.searchParams.get("url") ?? u.searchParams.get("q");
    if (!target) return value;
    value = target.trim();
  }
  return value;
}

/**
 * A job link from a feed, ready to store: redirects unwrapped and tracking parameters (`utm_*`,
 * `trk`, `refId` and similar) removed. Empty when it is not a public https page.
 */
export function cleanJobLink(raw: string): string {
  const safe = safeEmployerUrl(unwrapRedirect(raw));
  if (!safe.ok) return "";
  const u = new URL(safe.url);
  if (u.protocol !== "https:" || (GOOGLE.test(u.hostname) && u.pathname === "/url")) return "";
  for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
  u.hash = "";
  const url = u.toString();
  return url.length <= 2000 ? url : "";
}

/** Sites whose terms do not let an app like ours read their feeds or pages. */
const NOT_READ = /(^|\.)(linkedin\.com|naukri\.com|news\.google\.com|remotive\.com)$/;

/**
 * Check a feed address before the server reads it: https on the normal port, no sign-in details,
 * a public host name and never a bare IP address. The name's DNS answer is checked as well when
 * connecting (src/lib/sources/safe-fetch.ts), and every redirect passes through both checks.
 */
export function safeFeedUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: false, error: "Paste the RSS link." };
  if (!/^https:\/\//i.test(value)) return { ok: false, error: "The RSS link should start with https://" };
  const safe = safeEmployerUrl(value);
  if (!safe.ok) return safe;
  const u = new URL(safe.url);
  if (u.port) return { ok: false, error: "Links with a port number are not allowed." };
  const host = u.hostname.replace(/\.+$/, "");
  // The URL parser has already turned forms like 0x7f.1 or 2130706433 into a dotted address.
  if (host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".") || /\.(localhost|local|internal|lan|home|corp|arpa)$/.test(host)) {
    return { ok: false, error: "That link points to a private or local address." };
  }
  if (NOT_READ.test(host)) return { ok: false, error: "That site does not allow its feed to be used here. Use a Google Alert instead." };
  u.hash = "";
  return { ok: true, url: u.toString() };
}
