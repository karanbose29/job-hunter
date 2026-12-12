/**
 * Make an error message safe to log: no email addresses, no row contents from database errors,
 * no long ids or tokens, no query strings, and a bounded length.
 */
export function redact(message: string): string {
  return message
    .replace(/Failing row contains \([\s\S]*\)\.?/g, "Failing row contains (redacted).")
    .replace(/Key \(.*?\)=\(.*?\)/g, "Key (redacted)")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[token]")
    .replace(/\b(sb_(?:secret|publishable)_|re_)[\w-]+/g, "[key]")
    // AI provider keys: OpenAI / Anthropic / OpenRouter (sk-...), Google (AIza...), even partly masked.
    .replace(/\bsk-[\w*.-]{6,}/g, "[key]")
    .replace(/\bAIza[\w-]{10,}/g, "[key]")
    .replace(/\?[^\s"']*/g, "?[query]")
    .slice(0, 300);
}

/** A request path without its query string, with ids replaced, for grouping errors. */
export function redactPath(path: string): string {
  return redact(path.split("?")[0]);
}
