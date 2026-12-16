/** Settings for the /extension page, read from the environment so they change without a code edit. */

/**
 * The Supademo walkthrough to embed, from EXTENSION_DEMO_URL. Accepts the share link
 * (app.supademo.com/demo/<id>) or the embed link (app.supademo.com/embed/<id>) and returns the
 * embed link. Anything else is ignored, so the page never frames another site.
 */
export function demoEmbedUrl(raw = process.env.EXTENSION_DEMO_URL): string | null {
  const value = (raw ?? "").trim();
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  const m = url.pathname.match(/^\/(?:demo|embed)\/([A-Za-z0-9_-]{4,100})\/?$/);
  if (url.protocol !== "https:" || url.hostname !== "app.supademo.com" || !m) return null;
  return `https://app.supademo.com/embed/${m[1]}`;
}

/** The Chrome Web Store page, once it is live: CHROME_STORE_EXTENSION_ID plus CHROME_STORE_LIVE=1. */
export function storeUrl(id = process.env.CHROME_STORE_EXTENSION_ID, live = process.env.CHROME_STORE_LIVE): string | null {
  const clean = (id ?? "").trim();
  return live === "1" && /^[a-p]{32}$/.test(clean) ? `https://chromewebstore.google.com/detail/${clean}` : null;
}

export const BETA_DOWNLOAD = "/downloads/job-hunter-extension.zip";
