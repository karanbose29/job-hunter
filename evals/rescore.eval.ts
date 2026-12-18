/** Scores saved replies again with today's checks and scorer. Free: no AI is called. `EVAL_RESCORE=1 npm run eval` */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { it } from "vitest";
import { parseImportedResult } from "@/lib/ai/handoff";
import { draftsFromReply } from "@/lib/services/documents";
import { CASES, requestFor } from "./cases";
import { scoreDraft, total, type Score } from "./score";

const runs = path.join(import.meta.dirname, "runs");
it.runIf(process.env.EVAL_RESCORE === "1")("scores saved replies again", () => {
  for (const file of existsSync(runs) ? readdirSync(runs).filter((x) => x.endsWith(".json") && x !== "spent.json").sort() : []) {
    const { replies, summary } = JSON.parse(readFileSync(path.join(runs, file), "utf8")) as { replies: Record<string, string>; summary: { thinking: string } };
    const scores: Score[] = CASES.flatMap((c) => {
      const p = replies[c.id] ? parseImportedResult(replies[c.id]) : null;
      return p?.ok ? [scoreDraft(c, draftsFromReply(p.value, requestFor(c)), p.value.answers)] : [];
    });
    console.log(`\n== ${file} ${summary.thinking} ${JSON.stringify(total(scores, 0))}`);
    for (const s of scores) {
      for (const p of s.problems) console.log(`${s.id} | ${p.warned ? "warned" : "MISSED"} ${p.where} ${p.kind} ${p.what} | ${p.text.slice(0, 160)}`);
      for (const w of s.warningsToReview) console.log(`   ? ${s.id} | ${w.warning.slice(0, 120)} | ${w.text.slice(0, 120)}`);
    }
  }
});
