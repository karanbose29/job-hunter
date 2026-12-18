/**
 * Drafts every invented case with the real prompt, model and settings, and scores the replies.
 * Costs money: needs EVAL_GEMINI_API_KEY (or EVAL_ANTHROPIC_API_KEY for a Claude model), and stops
 * before its spending limit and before all runs together pass theirs. See README.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { buildRequest, readReply, runHostedCompletion } from "@/lib/ai/byok-router";
import { parseImportedResult } from "@/lib/ai/handoff";
import { HOSTED, HOSTED_DEFAULT } from "@/lib/ai/hosted";
import { draftsFromReply } from "@/lib/services/documents";
import { buildHuntPrompt, HUNT_SYSTEM_PROMPT } from "@/lib/services/hunt";
import { CASES, requestFor } from "./cases";
import { scoreDraft, total, voiceOf, worseThan, type Score, type Totals, type Voice } from "./score";
import { isEvalModel, MAX_USD, Meter, spentSoFar, TOTAL_USD, tokensOf, type EvalModel } from "./spend";

const dir = import.meta.dirname;
const ENV = path.join(dir, "..", ".env.eval.local");
if (existsSync(ENV)) process.loadEnvFile(ENV);

const EFFORTS = ["low", "medium", "high"];
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

/**
 * One Claude call with the request Job Hunter already sends to Anthropic for a candidate's own key
 * (buildRequest and readReply), and the same parser. Only the effort can be changed here.
 */
async function askClaude(model: EvalModel, key: string, systemPrompt: string, userPrompt: string, effort: string, meter: Meter, timeoutMs: number) {
  const built = buildRequest("anthropic", model, key, { systemPrompt, userPrompt, maxTokens: HOSTED.maxTokens, json: true });
  const body = JSON.parse(String(built.init.body));
  body.output_config.effort = effort;
  // An overloaded or rate-limited reply is not billed; try twice more after a wait.
  for (const wait of [0, 2000, 6000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (!meter.canCall()) throw new SpendingLimit();
    const res = await fetch(built.url, { ...built.init, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const json = (await res.json().catch(() => ({}))) as { stop_reason?: string; error?: { type?: string } };
    if (res.ok) {
      meter.add(tokensOf(json));
      if (json.stop_reason === "max_tokens") throw new Error("reply cut off at max_tokens");
      const reply = readReply("anthropic", json);
      return { raw: reply.text, parsed: parseImportedResult(reply.text) };
    }
    if (!(res.status === 429 || res.status >= 500)) throw new Error(`HTTP ${res.status} ${json.error?.type ?? ""}`);
  }
  throw new Error("still overloaded after two retries");
}
class SpendingLimit extends Error { constructor() { super("spending limit"); } }

it.skipIf(process.env.EVAL_RESCORE === "1")("drafts the invented cases and scores them", async () => {
  const model = process.env.EVAL_MODEL?.trim() || HOSTED_DEFAULT.model;
  if (!isEvalModel(model)) throw new Error(`EVAL_MODEL must be one of the models priced in evals/spend.ts, not ${model}.`);
  const claude = model.startsWith("claude-");
  const key = (claude ? process.env.EVAL_ANTHROPIC_API_KEY : process.env.EVAL_GEMINI_API_KEY)?.trim();
  if (!key) throw new Error(`Add ${claude ? "EVAL_ANTHROPIC_API_KEY" : "EVAL_GEMINI_API_KEY"} to .env.eval.local first. See evals/README.md.`);
  // Gemini: "before" is the model as it was left until 14 Dec 2026. Claude: low is what Job Hunter sends for a candidate's own key.
  const thinking = claude ? (process.env.EVAL_EFFORT ?? "low").toLowerCase() : (process.env.EVAL_THINKING ?? HOSTED.thinkingLevel).toUpperCase();
  if (claude && !EFFORTS.includes(thinking)) throw new Error("EVAL_EFFORT must be low, medium or high.");
  if (!claude && !["MINIMAL", "LOW", "MEDIUM", "HIGH"].includes(thinking)) throw new Error("EVAL_THINKING must be minimal, low, medium or high.");
  const only = process.env.EVAL_ONLY?.split(",").map((x) => x.trim());
  const cases = CASES.filter((c) => !only || only.includes(c.id));
  const meter = new Meter(model, Number(process.env.EVAL_MAX_USD ?? MAX_USD), HOSTED.maxTokens);
  console.log(`${model} (${thinking}): US$${meter.before.toFixed(4)} of US$${TOTAL_USD.toFixed(2)} already spent by earlier runs.`);
  process.env.HOSTED_AI_ENABLED = "1";
  process.env.HOSTED_GEMINI_API_KEY = claude ? "unused" : key;

  const scores: Score[] = [];
  const voices: Voice[] = [];
  const replies: Record<string, string> = {};
  const seconds: number[] = [];
  let failed = 0;
  let badJson = 0;
  let stopped = false;
  // One retry of an overloaded provider goes through here too, so every billed call is counted.
  const fetcher: typeof fetch = async (url, init) => {
    if (!meter.canCall()) { stopped = true; throw new SpendingLimit(); }
    const body = JSON.parse(String(init!.body));
    body.generationConfig.thinkingConfig = { thinkingLevel: thinking };
    const res = await fetch(url, { ...init, body: JSON.stringify(body) });
    if (res.ok) meter.add(tokensOf(await res.clone().json().catch(() => ({}))));
    return res;
  };
  for (const c of cases) {
    if (!meter.canCall()) { stopped = true; break; }
    const req = requestFor(c);
    const userPrompt = buildHuntPrompt(req, c.unanswerable ?? []);
    const start = Date.now();
    try {
      const reply = claude
        ? await askClaude(model, key, HUNT_SYSTEM_PROMPT, userPrompt, thinking, meter, 180_000)
        : await runHostedCompletion({ systemPrompt: HUNT_SYSTEM_PROMPT, userPrompt, engine: HOSTED_DEFAULT }, { fetcher });
      replies[c.id] = reply.raw;
      if (!reply.parsed.ok) { badJson++; throw new Error(reply.parsed.error); }
      const drafts = draftsFromReply(reply.parsed.value, req);
      scores.push(scoreDraft(c, drafts, reply.parsed.value.answers));
      voices.push(voiceOf(drafts, reply.parsed.value.answers));
      seconds.push((Date.now() - start) / 1000);
    } catch (e) {
      // Gemini's path turns the fetcher's error into a provider error, so the flag is what tells.
      if (e instanceof SpendingLimit || stopped) { stopped = true; break; }
      failed++;
      console.log(`${c.id}: FAILED ${(e as Error).message.replaceAll(key, "(key)")}`);
    }
  }

  const totals = total(scores, failed);
  for (const s of scores) {
    console.log(`\n${s.id}: ${s.lines} lines, ${s.problems.length} problems${s.thin.length ? ` (${s.thin.join("; ")})` : ""}`);
    for (const p of s.problems) console.log(`  ${p.warned ? "warned" : "MISSED"}  ${p.where} ${p.kind}: ${p.what}\n          ${p.text}`);
    for (const w of s.warningsToReview) console.log(`  false alarm?  ${w.warning}\n          ${w.text}`);
  }
  const each = (n: number) => Math.round(n / Math.max(1, meter.calls));
  const summary = {
    model, thinking, ...totals, bad_json: badJson,
    dashes: voices.reduce((n, v) => n + v.dashes, 0), hype: voices.flatMap((v) => v.hype),
    seconds_each: Math.round(seconds.reduce((a, b) => a + b, 0) / Math.max(1, seconds.length)), seconds_median: Number(median(seconds).toFixed(1)), seconds_max: Number(Math.max(0, ...seconds).toFixed(1)),
    calls: meter.calls, input_tokens_each: each(meter.input), output_tokens_each: each(meter.output), thinking_tokens_each: each(meter.thinking),
    usd: Number(meter.spent.toFixed(4)), usd_each: Number((meter.spent / Math.max(1, meter.calls)).toFixed(5)),
    usd_all_runs: Number(spentSoFar().toFixed(4)), stopped_at_limit: stopped,
  };
  console.log("\n" + JSON.stringify(summary, null, 1));
  mkdirSync(path.join(dir, "runs"), { recursive: true });
  writeFileSync(path.join(dir, "runs", `${new Date().toISOString().replace(/[:.]/g, "-")}-${model}-${thinking.toLowerCase()}.json`), JSON.stringify({ summary, scores, voices, replies }, null, 1));

  // The baseline is the live model and setting; other models are only compared with it, never held to it.
  const baseline = path.join(dir, "baseline.json");
  const complete = !only && !stopped;
  const live = model === HOSTED_DEFAULT.model && thinking === HOSTED.thinkingLevel;
  if (process.env.EVAL_SAVE_BASELINE === "1") {
    if (!complete || !live) throw new Error("Only a complete run of the live model and setting can become the baseline.");
    writeFileSync(baseline, JSON.stringify(summary, null, 1) + "\n");
  } else if (complete && existsSync(baseline)) {
    const why = worseThan(totals, JSON.parse(readFileSync(baseline, "utf8")) as Totals);
    if (live) expect(why, "worse than evals/baseline.json").toEqual([]);
    else console.log(`Against the baseline: ${why.length ? why.join(", ") : "at least as good"}`);
  }
});
