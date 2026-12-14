/** Spending on one eval run, in US dollars, from the token counts Gemini returns. */
// gemini-3.5-flash-lite, per million tokens, checked 14 Dec 2026. Thinking is billed as output.
const IN = 0.3;
const OUT = 2.5;
export const MAX_USD = 0.5;

type Usage = { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
export const costOf = (u: Usage) => ((u.promptTokenCount ?? 0) * IN + ((u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0)) * OUT) / 1e6;
/** The most one call can cost: a long prompt and every output token. */
export const worstCall = (maxTokens: number) => (8000 * IN + maxTokens * OUT) / 1e6;

export class Meter {
  spent = 0;
  thinking = 0;
  calls = 0;
  constructor(readonly limit: number, readonly maxTokens: number) {
    if (!(limit > 0 && limit <= MAX_USD)) throw new Error(`The limit must be above 0 and at most US$${MAX_USD} a run.`);
  }
  /** Checked before each call, so a run stops before it could pass the limit. */
  canCall = () => this.spent + worstCall(this.maxTokens) <= this.limit;
  /** A reply with no counts is taken at its worst. */
  add(u: Usage | undefined) {
    this.calls++;
    this.spent += u?.promptTokenCount ? costOf(u) : worstCall(this.maxTokens);
    this.thinking += u?.thoughtsTokenCount ?? 0;
  }
}
