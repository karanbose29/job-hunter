/**
 * Drafts every invented case with the real prompt, model and settings, and scores the replies.
 * Costs money: needs EVAL_GEMINI_API_KEY, and stops before its spending limit. See README.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { runHostedCompletion } from "@/lib/ai/byok-router";
import { HOSTED, HOSTED_DEFAULT } from "@/lib/ai/hosted";
import { draftsFromReply } from "@/lib/services/documents";
import { buildHuntPrompt, HUNT_SYSTEM_PROMPT } from "@/lib/services/hunt";
import { CASES, requestFor } from "./cases";
import { scoreDraft, total, worseThan, type Score, type Totals } from "./score";
import { MAX_USD, Meter } from "./spend";

const dir = import.meta.dirname;
const ENV = path.join(dir, "..", ".env.eval.local");
if (existsSync(ENV)) process.loadEnvFile(ENV);

it.skipIf(process.env.EVAL_RESCORE === "1")("drafts the invented cases and scores them", async () => {
  const key = process.env.EVAL_GEMINI_API_KEY?.trim();
  if (!key) throw new Error("Add EVAL_GEMINI_API_KEY to .env.eval.local first. See evals/README.md.");
  // "before" is the model as it was left until 14 Dec 2026; the model itself is never changed here.
  const thinking = (process.env.EVAL_THINKING ?? HOSTED.thinkingLevel).toUpperCase();
  if (!["MINIMAL", "LOW", "MEDIUM", "HIGH"].includes(thinking)) throw new Error("EVAL_THINKING must be minimal, low, medium or high.");
  const only = process.env.EVAL_ONLY?.split(",").map((x) => x.trim());
  const cases = CASES.filter((c) => !only || only.includes(c.id));
  const meter = new Meter(Number(process.env.EVAL_MAX_USD ?? MAX_USD), HOSTED.maxTokens);
  process.env.HOSTED_AI_ENABLED = "1";
  process.env.HOSTED_GEMINI_API_KEY = key;

  const scores: Score[] = [];
  const replies: Record<string, string> = {};
  const seconds: number[] = [];
  let failed = 0;
  let stopped = false;
  // One retry of an overloaded provider goes through here too, so every billed call is counted.
  const fetcher: typeof fetch = async (url, init) => {
    if (!meter.canCall()) { stopped = true; throw new Error("spending limit"); }
    const body = JSON.parse(String(init!.body));
    body.generationConfig.thinkingConfig = { thinkingLevel: thinking };
    const res = await fetch(url, { ...init, body: JSON.stringify(body) });
    if (res.ok) meter.add(((await res.clone().json().catch(() => ({}))) as { usageMetadata?: object }).usageMetadata);
    return res;
  };
  for (const c of cases) {
    if (!meter.canCall()) { stopped = true; break; }
    const req = requestFor(c);
    const start = Date.now();
    try {
      const reply = await runHostedCompletion({ systemPrompt: HUNT_SYSTEM_PROMPT, userPrompt: buildHuntPrompt(req, c.unanswerable ?? []) }, { fetcher });
      replies[c.id] = reply.raw;
      if (!reply.parsed.ok) throw new Error(reply.parsed.error);
      scores.push(scoreDraft(c, draftsFromReply(reply.parsed.value, req), reply.parsed.value.answers));
      seconds.push((Date.now() - start) / 1000);
    } catch (e) {
      if (stopped) break;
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
  const summary = { model: HOSTED_DEFAULT.model, thinking, ...totals, seconds_each: Math.round(seconds.reduce((a, b) => a + b, 0) / Math.max(1, seconds.length)), thinking_tokens_each: Math.round(meter.thinking / Math.max(1, meter.calls)), usd: Number(meter.spent.toFixed(4)), stopped_at_limit: stopped };
  console.log("\n" + JSON.stringify(summary, null, 1));
  mkdirSync(path.join(dir, "runs"), { recursive: true });
  writeFileSync(path.join(dir, "runs", `${new Date().toISOString().replace(/[:.]/g, "-")}-${thinking.toLowerCase()}.json`), JSON.stringify({ summary, scores, replies }, null, 1));

  const baseline = path.join(dir, "baseline.json");
  const complete = !only && !stopped;
  if (process.env.EVAL_SAVE_BASELINE === "1") {
    if (!complete) throw new Error("Only a complete run can become the baseline.");
    writeFileSync(baseline, JSON.stringify(summary, null, 1) + "\n");
  } else if (complete && existsSync(baseline)) {
    expect(worseThan(totals, JSON.parse(readFileSync(baseline, "utf8")) as Totals), "worse than evals/baseline.json").toEqual([]);
  }
});
