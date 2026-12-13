/**
 * Whether a request may have come from one of our own pages. Browsers send `Origin` with every
 * POST, so another site cannot use a visitor's browser to call us. `null` (a sandboxed page, for
 * example) is not an address, so it never matches. Calls without the header are not from a page.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return !origin || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
}

/** The Chrome extension's id, fixed by the public `key` in extension/manifest.json. A Chrome Web Store copy may get another id; add it here then. */
export const EXTENSION_ORIGINS = ["chrome-extension://kdibdgembjoehigjnfcbobidjbhknlha"];

/** As sameOrigin, and also allows our own Chrome extension's side panel. No other extension's pages are accepted. */
export function sameOriginOrExtension(req: Request): boolean {
  return sameOrigin(req) || EXTENSION_ORIGINS.includes(req.headers.get("origin") ?? "");
}
