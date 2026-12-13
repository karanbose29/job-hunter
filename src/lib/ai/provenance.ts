/**
 * Where a draft's wording came from. Drafts from the candidate's own AI app record what the
 * candidate said they used; drafts from an agent run on their own key record the provider Job
 * Hunter called, marked with OWN_KEY_SUFFIX.
 */
export const OWN_KEY_SUFFIX = " (own key)";

/** "your own AI key (openai)" or "your own AI app (claude, as you reported)", from the candidate's side ("your") or a third party's ("the candidate's"). */
export function aiSource(reported: string | null, who: "your" | "the candidate's"): string {
  if (reported?.endsWith(OWN_KEY_SUFFIX)) return `${who} own AI key (${reported.slice(0, -OWN_KEY_SUFFIX.length)})`;
  const by = who === "your" ? "as you reported" : "as reported by the candidate";
  return `${who} own AI app${reported ? ` (${reported}, ${by})` : ""}`;
}
