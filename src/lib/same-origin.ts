/**
 * Whether a request may have come from one of our own pages. Browsers send `Origin` with every
 * POST, so another site cannot use a visitor's browser to call us. `null` (a sandboxed page, for
 * example) is not an address, so it never matches. Calls without the header are not from a page.
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return !origin || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
}
