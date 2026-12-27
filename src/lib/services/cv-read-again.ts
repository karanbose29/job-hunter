import "server-only";
import { cvReadEnabled, hostedEngine } from "@/lib/ai/hosted";
import { missesJobs } from "@/lib/cv/confidence";
import { draftProfileFromText, type ReaderRules } from "@/lib/cv/parse";
import { buildReadPrompt, draftFromReply, linesToSend, parseReadReply, READ_MAX_CHARS, READ_MAX_TOKENS, READ_SYSTEM_PROMPT, wasReadAgain } from "@/lib/cv/read-again";
import { prefillFromCv } from "@/lib/prefill";
import type { ProfileData } from "@/lib/profile";
import { ADAPT_RUN, countedRun, HuntUpstreamError, QuotaExceededError, type HuntDeps } from "./hunt";
import { loadReaderRules } from "./learning-rules";
import { getProfileState, writeDraft, type ProfileVersion } from "./profile";
import { UserError, type Ctx } from "./types";

/**
 * Read a CV again with Job Hunter's AI, when the rules seem to have missed jobs in it.
 *
 * - Offered on a draft made from an upload, and only sent when the candidate presses the button after
 *   agreeing to Job Hunter's AI: hosted_claim_run refuses a call without that agreement.
 * - Only on Job Hunter's AI, never the candidate's own key. The run is handed back, as the misread was
 *   ours, but the call counts towards every limit (20 a month each, and those shared by everyone).
 * - The rules' draft stays unless the reply has more jobs. src/lib/cv/read-again.ts takes every word from the CV.
 */

export type ReadDeps = HuntDeps & {
  on?: () => Promise<boolean>;
  getProfileState?: typeof getProfileState;
  cvText?: (ctx: Ctx, cvId: string) => Promise<string | null>;
  loadRules?: (ctx: Ctx) => Promise<ReaderRules>;
  writeDraft?: typeof writeDraft;
};

async function cvTextDb(ctx: Ctx, cvId: string): Promise<string | null> {
  const res = await ctx.supabase.from("cv_documents").select("extracted_text").eq("id", cvId).eq("user_id", ctx.userId).maybeSingle();
  if (res.error) throw new Error("load CV text: " + res.error.message);
  return (res.data?.extracted_text as string | null | undefined) ?? null;
}

const withDefaults = (deps: ReadDeps) => ({
  on: deps.on ?? cvReadEnabled,
  engine: deps.hostedEngine ?? hostedEngine,
  state: deps.getProfileState ?? getProfileState,
  cvText: deps.cvText ?? cvTextDb,
  rules: deps.loadRules ?? ((ctx: Ctx) => loadReaderRules(ctx.supabase)),
  write: deps.writeDraft ?? writeDraft,
});

/** The parts a read replaces, to tell whether the candidate has changed them. */
const parts = (d: ProfileData) => JSON.stringify([d.facts.map((f) => [f.kind, f.text]), d.skills]);

type Readable = { text: string; rulesRead: ProfileData; edited: boolean; rules: ReaderRules };
async function readable(ctx: Ctx, draft: ProfileVersion | null, d: ReturnType<typeof withDefaults>): Promise<Readable | null> {
  if (!draft?.source_cv_id || wasReadAgain(draft.warnings) || !(await d.on())) return null;
  const [text, rules] = await Promise.all([d.cvText(ctx, draft.source_cv_id), d.rules(ctx)]);
  if (!text || text.length > READ_MAX_CHARS || !missesJobs(text, draft.data)) return null;
  const rulesRead = draftProfileFromText(text, new Date(), rules).data;
  return { text, rulesRead, edited: parts(rulesRead) !== parts(draft.data), rules };
}

/** Whether to offer a second read of this draft's CV, and whether it would replace the candidate's own changes. */
export async function readAgainOffer(ctx: Ctx, draft: ProfileVersion, deps: ReadDeps = {}): Promise<{ edited: boolean } | null> {
  const r = await readable(ctx, draft, withDefaults(deps));
  return r && { edited: r.edited };
}

/** Read the draft's CV with the AI and replace its work history, education and skills. "same" when the AI found no more jobs: the draft is left as it is. */
export async function readCvAgain(ctx: Ctx, input: { accountName?: string; replaceEdits?: boolean } = {}, deps: ReadDeps = {}): Promise<"read" | "same"> {
  const d = withDefaults(deps);
  const { draft } = await d.state(ctx);
  const r = await readable(ctx, draft, d);
  if (!draft || !r) throw new UserError("This CV cannot be read again here. Reload the page, and add anything that is missing yourself.");
  if (r.edited && !input.replaceEdits) throw new UserError("You have changed this draft since your CV was read. Press Read my CV again to choose whether to replace your changes.");

  const lines = linesToSend(r.text, [draft.data.full_name, input.accountName ?? ""]);
  try {
    const { value: reply } = await countedRun(ctx, { kind: "hosted", ...(await d.engine()) }, ADAPT_RUN, deps, async (complete) => {
      const res = await complete({ systemPrompt: READ_SYSTEM_PROMPT, userPrompt: buildReadPrompt(lines), maxTokens: READ_MAX_TOKENS, noThinking: true });
      const parsed = parseReadReply(res.raw);
      if (!parsed) throw new HuntUpstreamError("The AI's reply could not be used, so your draft is unchanged. Try again, or add your jobs yourself.", "bad_response", true);
      return parsed;
    }, "cv_read", true);

    // The candidate may have saved, or uploaded another CV, while they waited. Theirs wins.
    const latest = (await d.state(ctx)).draft;
    if (!latest || latest.id !== draft.id || JSON.stringify([latest.data, latest.preferences]) !== JSON.stringify([draft.data, draft.preferences])) {
      throw new UserError("Your draft changed while your CV was being read, so we left it as it is.");
    }
    const next = draftFromReply({ lines, reply, draft: draft.data, rulesRead: r.rulesRead, warnings: draft.warnings, skillRules: r.rules.skills });
    if (!next) return "same";
    await d.write(ctx, next.data, prefillFromCv(draft.preferences, next.data), next.warnings, draft.source_cv_id);
    return "read";
  } catch (e) {
    // The same limits as preparing jobs, but here the candidate can simply fill in what is missing.
    if (e instanceof QuotaExceededError) throw new UserError(`You have used your share of Job Hunter's AI until ${new Date(e.resetsAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "UTC" })}. Your draft is unchanged: add your jobs yourself.`);
    if (e instanceof HuntUpstreamError && e.kind === "busy") throw new HuntUpstreamError("Job Hunter's AI cannot read CVs right now. Your draft is unchanged: try again later, or add your jobs yourself.", "busy", true);
    throw e;
  }
}
