/**
 * Whether a request may have come from one of our own pages. Browsers send `Origin` with every
 * POST, so another site cannot use a visitor's browser to call us. `null` (a sandboxed page, for
 * example) is not an address, so it never matches. Calls without the header are not from a page.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return !origin || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
}

/** The Chrome extension's id when loaded unpacked, fixed by the public `key` in extension/manifest.json. */
export const EXTENSION_ORIGINS = ["chrome-extension://kdibdgembjoehigjnfcbobidjbhknlha"];

/**
 * The Chrome Web Store copy gets its own id (the store build leaves the key out). Set it in
 * CHROME_STORE_EXTENSION_ID once the store shows the item id: 32 letters from a to p.
 */
export function storeExtensionOrigin(id = process.env.CHROME_STORE_EXTENSION_ID): string | null {
  const clean = (id ?? "").trim();
  return /^[a-p]{32}$/.test(clean) ? `chrome-extension://${clean}` : null;
}

/** As sameOrigin, and also allows our own Chrome extension's side panel. No other extension's pages are accepted. */
export function sameOriginOrExtension(req: Request): boolean {
  const origin = req.headers.get("origin") ?? "";
  return sameOrigin(req) || EXTENSION_ORIGINS.includes(origin) || (origin !== "" && origin === storeExtensionOrigin());
}
