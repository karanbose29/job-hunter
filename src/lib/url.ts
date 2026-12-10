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
