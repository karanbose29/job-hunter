import "server-only";
import { runHostedCompletion } from "@/lib/ai/byok-router";
import type { HostedEngine } from "@/lib/ai/hosted";
import { draftsFromReply } from "./documents";
import { buildHuntPrompt, HUNT_SYSTEM_PROMPT } from "./hunt";
import { CASES, requestFor } from "../../../evals/cases";
import { scoreDraft, type Problem } from "../../../evals/score";

export type EngineTest =
  | { ok: true; seconds: number; lines: number; problems: Problem[] }
  | { ok: false; seconds: number; error: string };

/**
 * One paid call: an invented candidate and job (evals/cases.ts, no real person's data) drafted on
 * this provider and model with the real prompt, then scored with the same checks as the evals.
 * For /admin, before switching Job Hunter's AI. It is not counted in anyone's allowance.
 */
export async function testHostedEngine(engine: HostedEngine, deps: { complete?: typeof runHostedCompletion } = {}): Promise<EngineTest> {
  const c = CASES[0];
  const req = requestFor(c);
  const start = Date.now();
  const seconds = () => Math.round((Date.now() - start) / 100) / 10;
  try {
    const reply = await (deps.complete ?? runHostedCompletion)({ systemPrompt: HUNT_SYSTEM_PROMPT, userPrompt: buildHuntPrompt(req, c.unanswerable ?? []), engine, meter: { kind: "test", units: 0 } });
    if (!reply.parsed.ok) return { ok: false, seconds: seconds(), error: "The reply was not in the form Job Hunter reads." };
    const score = scoreDraft(c, draftsFromReply(reply.parsed.value, req), reply.parsed.value.answers);
    return { ok: true, seconds: seconds(), lines: score.lines, problems: score.problems };
  } catch (e) {
    return { ok: false, seconds: seconds(), error: e instanceof Error ? e.message.slice(0, 200) : "The call failed." };
  }
}

/** The /admin message for a test. Problems the drafts already warned about count as caught. */
export function engineTestMessage(name: string, t: EngineTest): { ok: boolean; text: string } {
  if (!t.ok) return { ok: false, text: `Test on ${name} failed after ${t.seconds} s: ${t.error}` };
  const missed = t.problems.filter((p) => !p.warned);
  if (missed.length === 0) {
    const caught = t.problems.length ? ` ${t.problems.length} flagged for the candidate to check, as they should be.` : "";
    return { ok: true, text: `Test on ${name} passed in ${t.seconds} s: ${t.lines} lines, no unflagged problems.${caught}` };
  }
  const kinds = [...new Set(missed.map((p) => `${p.kind} (${p.what})`))].slice(0, 4).join(", ");
  return { ok: false, text: `Test on ${name} found ${missed.length} unflagged ${missed.length === 1 ? "problem" : "problems"} in ${t.lines} lines, in ${t.seconds} s: ${kinds}. Think twice before switching.` };
}
