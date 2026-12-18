/** Spending on eval runs, in US dollars, from the token counts each provider returns. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Per million tokens. Thinking is billed as output on every model here. */
export const PRICES = {
  // Checked 14 Dec 2026.
  "gemini-3.5-flash-lite": { in: 0.3, out: 2.5 },
  // Checked 18 Dec 2026, Anthropic's price list. Haiku's price is for prompts up to 100K tokens.
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
} as const;
export type EvalModel = keyof typeof PRICES;
export const isEvalModel = (m: string): m is EvalModel => m in PRICES;

/** The most one run may spend. */
export const MAX_USD = 0.75;
/** The most all runs together may spend, kept in runs/spent.json. Approved 18 Dec 2026 for the Claude comparison. */
export const TOTAL_USD = 1.0;
const LEDGER = path.join(import.meta.dirname, "runs", "spent.json");

/** Token counts in one shape, from Gemini's usageMetadata or Anthropic's usage. */
export type Tokens = { input: number; output: number; thinking: number };
export function tokensOf(body: unknown): Tokens | null {
  const b = (body ?? {}) as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }; usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number } };
  if (b.usageMetadata?.promptTokenCount) {
    const u = b.usageMetadata;
    return { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), thinking: u.thoughtsTokenCount ?? 0 };
  }
  // Anthropic counts thinking inside output_tokens and does not report it apart.
  if (b.usage?.input_tokens) {
    const u = b.usage;
    return { input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens ?? 0, thinking: 0 };
  }
  return null;
}
export const costOf = (model: EvalModel, t: Tokens) => (t.input * PRICES[model].in + t.output * PRICES[model].out) / 1e6;
/** The most one call can cost: a long prompt and every output token. */
export const worstCall = (model: EvalModel, maxTokens: number) => (8000 * PRICES[model].in + maxTokens * PRICES[model].out) / 1e6;

export const spentSoFar = () => (existsSync(LEDGER) ? (JSON.parse(readFileSync(LEDGER, "utf8")) as { usd: number }).usd : 0);

export class Meter {
  spent = 0;
  calls = 0;
  input = 0;
  output = 0;
  thinking = 0;
  readonly before = spentSoFar();
  constructor(readonly model: EvalModel, readonly limit: number, readonly maxTokens: number, readonly total = TOTAL_USD) {
    if (!(limit > 0 && limit <= MAX_USD)) throw new Error(`The limit must be above 0 and at most US$${MAX_USD} a run.`);
  }
  /** Checked before each call, so neither this run nor all runs together can pass their limit. */
  canCall = () => {
    const next = this.spent + worstCall(this.model, this.maxTokens);
    return next <= this.limit && this.before + next <= this.total;
  };
  /** A reply with no counts is taken at its worst. Every call is written down at once, so a crash loses nothing. */
  add(t: Tokens | null) {
    this.calls++;
    this.spent += t ? costOf(this.model, t) : worstCall(this.model, this.maxTokens);
    if (t) { this.input += t.input; this.output += t.output; this.thinking += t.thinking; }
    mkdirSync(path.dirname(LEDGER), { recursive: true });
    writeFileSync(LEDGER, JSON.stringify({ usd: Number((this.before + this.spent).toFixed(6)), limit: this.total, updated: new Date().toISOString() }, null, 1) + "\n");
  }
}
