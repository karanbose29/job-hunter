import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ByokConfigurationError, ByokProviderError, runByokCompletion, runHostedCompletion } from "@/lib/ai/byok-router";
import { HOSTED, HOSTED_DEFAULT, hostedCopy, hostedEnabled, hostedEngine, hostedEngineName, type HostedCopy, type HostedEngine } from "@/lib/ai/hosted";
import { engineName, type Provider } from "@/lib/ai/providers";
import { buildCvPrompt, CV_SYSTEM_PROMPT, cvFromReply, parseCvReply, sourcesOf, type CvReply, type Sources } from "@/lib/cv/generate";
import { intakeSchema, type Intake } from "@/lib/cv/intake";
import { draftProfileFromText } from "@/lib/cv/parse";
import { prefillFromCv } from "@/lib/prefill";
import { roleName } from "@/lib/preference-values";
import { preferencesSchema } from "@/lib/profile";
import { anonClient } from "@/lib/supabase/anon";
import { byokEnabled, listAiConnections } from "./ai-connections";
import { agreedTo, ConsentNeededError, cronSecret, HuntUpstreamError, markKeyInvalidDb, pickConnection, setHostedAgreed } from "./hunt";
import { getProfileState, storeCv, writeDraft } from "./profile";
import { UserError, type Ctx } from "./types";

/**
 * Building a CV for a candidate who has none, or whose CV reads badly, from five questions or
 * pasted text. One build an account is free on Job Hunter's key (more if given from /admin); after that it runs on the
 * candidate's own key, or as a request they copy into their own AI app.
 *
 * - The free build is taken (consume_free_cv_build) before the AI is called, and handed back if no
 *   CV comes of it, so two builds started together cannot both be free.
 * - The result is a draft profile the candidate checks and approves. The Word file (/cv) is made
 *   from the approved profile, as for every other CV.
 * - The name, email, phone number and links are taken out before anything is sent, on every route.
 */

export const FREE_CV_BUILDS = 1;

/** "auto": the free build, then their own key, then their AI app. "own" leaves the free build unused. */
export type BuildRoute = "auto" | "own" | "app";
export type HandoffReason = "used" | "busy" | "off" | "chosen";
export type BuildResult =
  | { status: "built"; by: "hosted" | "own"; engine: string }
  | { status: "handoff"; reason: HandoffReason; text: string };

export type CvBuildState = {
  /** Whether Job Hunter's AI is on here at all; without it no build is free. */
  hosted: boolean;
  used: number;
  /** Free builds this account gets: FREE_CV_BUILDS plus any extra from /admin. */
  allowed: number;
  agreed: boolean;
  /** Who Job Hunter's AI is now, in the words the page uses. */
  hostedAs: HostedCopy;
  /** The candidate's own usable AI key, by name. */
  ownEngine: string | null;
  hasDraft: boolean;
  fullName: string;
};

type Db = { anon?: SupabaseClient; cronSecret?: string };
export type CvDeps = Db & {
  hosted?: () => boolean | Promise<boolean>;
  hostedEngine?: () => Promise<HostedEngine>;
  enabled?: () => boolean;
  consume?: (userId: string) => Promise<"free" | "used" | "busy">;
  release?: (userId: string) => Promise<void>;
  completeHosted?: typeof runHostedCompletion;
  complete?: typeof runByokCompletion;
  listAiConnections?: typeof listAiConnections;
  markKeyInvalid?: (userId: string, provider: Provider) => Promise<void>;
  setAgreed?: typeof setHostedAgreed;
  save?: (ctx: Ctx, intake: Intake, src: Sources, reply: CvReply) => Promise<void>;
};

/** Take the account's free build. Throws ConsentNeededError when they have not agreed to Job Hunter's AI. */
async function consumeDb(userId: string, deps: Db): Promise<"free" | "used" | "busy"> {
  const res = await (deps.anon ?? anonClient()).rpc("consume_free_cv_build", { p_secret: cronSecret(deps), p_user_id: userId });
  if (!res.error) return res.data === true ? "free" : "used";
  const m = res.error.message;
  if (/consent needed/.test(m)) throw new ConsentNeededError();
  if (/hosted ai busy/.test(m)) {
    console.error("[hosted ai limit reached]");
    return "busy";
  }
  if (/account is being deleted/.test(m)) throw new UserError("Your account is being deleted, so nothing new can be made.");
  throw new Error("take free CV build: " + m);
}

async function releaseDb(userId: string, deps: Db) {
  const res = await (deps.anon ?? anonClient()).rpc("release_free_cv_build", { p_secret: cronSecret(deps), p_user_id: userId });
  if (res.error) console.error("[free CV build not handed back]", res.error.code ?? "error");
}

/** Save the CV in a reply as the candidate's draft profile. An approved profile stays in use until they approve this one. */
async function saveDb(ctx: Ctx, intake: Intake, src: Sources, reply: CvReply) {
  const { draft, approved } = await getProfileState(ctx);
  const known = (draft ?? approved)?.data;
  const found = intake.mode === "text" ? draftProfileFromText(intake.text).data : null;
  const built = cvFromReply(intake, src, reply, {
    full_name: intake.fullName || known?.full_name || found?.full_name || "",
    email: known?.email || found?.email || "",
    phone: known?.phone || found?.phone || "",
    location: known?.location || found?.location || "",
  });
  if (!built) throw new HuntUpstreamError("The AI's reply had no job in it that matches what you entered.", "bad_response");
  const prefs = draft?.preferences ?? approved?.preferences ?? preferencesSchema.parse({});
  const chosen = prefs.desired_roles || !intake.targetRole ? prefs : { ...prefs, desired_roles: roleName(intake.targetRole) };
  await writeDraft(ctx, built.data, prefillFromCv(chosen, built.data), built.warnings, null);
}

function withDefaults(deps: CvDeps) {
  return {
    hosted: deps.hosted ?? hostedEnabled,
    hostedEngine: deps.hostedEngine ?? hostedEngine,
    enabled: deps.enabled ?? byokEnabled,
    consume: deps.consume ?? ((u: string) => consumeDb(u, deps)),
    release: deps.release ?? ((u: string) => releaseDb(u, deps)),
    completeHosted: deps.completeHosted ?? runHostedCompletion,
    complete: deps.complete ?? runByokCompletion,
    listAiConnections: deps.listAiConnections ?? listAiConnections,
    markKeyInvalid: deps.markKeyInvalid ?? ((u: string, p: Provider) => markKeyInvalidDb(u, p, deps)),
    setAgreed: deps.setAgreed ?? setHostedAgreed,
    save: deps.save ?? saveDb,
  };
}

/** Check what was entered, and number its lines. */
function read(raw: unknown): { intake: Intake; src: Sources } {
  const parsed = intakeSchema.safeParse(raw);
  if (!parsed.success) {
    const { path, message } = parsed.error.issues[0];
    const job = path[0] === "roles" && typeof path[1] === "number" ? `Job ${path[1] + 1}: ` : "";
    throw new UserError(`${job}${/^(Add|Paste|Keep|Write|Choose)/.test(message) ? message : "Something you entered is too long or missing. Check it and try again."}`);
  }
  const src = sourcesOf(parsed.data);
  if (src.lines.length === 0) throw new UserError("There is nothing to build a CV from yet.");
  return { intake: parsed.data, src };
}

function usable(raw: string): CvReply {
  const reply = parseCvReply(raw);
  if (!reply.ok) throw new HuntUpstreamError("The AI's reply could not be used. Try again.", "bad_response");
  return reply.value;
}

/** Build a CV from what the candidate entered, or return the request for their own AI app. */
export async function buildCv(ctx: Ctx, input: { intake: unknown; route?: BuildRoute; agree?: boolean }, deps: CvDeps = {}): Promise<BuildResult> {
  const d = withDefaults(deps);
  const { intake, src } = read(input.intake);
  const route = input.route ?? "auto";
  const prompts = { systemPrompt: CV_SYSTEM_PROMPT, userPrompt: buildCvPrompt(intake, src) };
  const handoff = (reason: HandoffReason): BuildResult => ({ status: "handoff", reason, text: `${prompts.systemPrompt}\n\n${prompts.userPrompt}` });
  if (route === "app") return handoff("chosen");

  let why: HandoffReason = route === "own" ? "chosen" : "off";
  if (route === "auto" && await d.hosted()) {
    if (input.agree) await d.setAgreed(ctx, true);
    // Read before the build is taken: consume_free_cv_build checks consent against the same setting.
    const engine = await d.hostedEngine();
    const free = await d.consume(ctx.userId);
    if (free === "free") {
      try {
        const reply = await d.completeHosted({ ...prompts, engine, thinkingLevel: HOSTED.cvThinkingLevel, meter: { kind: "cv_build", units: 0 }, userId: ctx.userId });
        await d.save(ctx, intake, src, usable(reply.raw));
      } catch (e) {
        await d.release(ctx.userId);
        if (e instanceof ByokProviderError || e instanceof ByokConfigurationError) {
          // A rejected key or empty balance is ours to fix, so it is logged and not explained to the candidate.
          const kind = e instanceof ByokProviderError ? e.kind : "configuration";
          console.error("[hosted ai failed]", kind);
          throw new HuntUpstreamError(kind === "refused" || kind === "bad_response" ? e.message : "Job Hunter's AI is busy right now. Try again in a few minutes.", kind, true);
        }
        if (e instanceof HuntUpstreamError) throw new HuntUpstreamError(e.message, e.kind, true);
        throw e;
      }
      return { status: "built", by: "hosted", engine: hostedEngineName(engine) };
    }
    why = free;
  }

  const own = d.enabled() ? pickConnection(await d.listAiConnections(ctx)) : null;
  if (!own) return handoff(why);
  try {
    const reply = await d.complete({
      userId: ctx.userId, provider: own.provider, model: own.default_model, ...prompts, trace: { spanName: "cv_build" },
      // A whole CV is a longer reply than a job's drafts, so it gets longer than the usual 25 seconds.
      timeoutMs: 60_000,
      ...(own.provider === "gemini" && own.default_model === HOSTED_DEFAULT.model ? { thinkingLevel: HOSTED.cvThinkingLevel } : {}),
    }, { anon: deps.anon, cronSecret: deps.cronSecret });
    await d.save(ctx, intake, src, usable(reply.raw));
  } catch (e) {
    if (e instanceof ByokProviderError && e.kind === "auth") await d.markKeyInvalid(ctx.userId, own.provider);
    if (e instanceof ByokProviderError) throw new HuntUpstreamError(e.message, e.kind);
    if (e instanceof ByokConfigurationError) throw new HuntUpstreamError(e.message, "configuration");
    throw e;
  }
  return { status: "built", by: "own", engine: engineName(own.provider, own.default_model) };
}

/**
 * Build a CV from a reply pasted back from the candidate's own AI app. The lines are numbered again
 * from what they entered, so the reply is checked in the same way and nothing in it is trusted.
 */
export async function importCvReply(ctx: Ctx, input: { intake: unknown; reply: string }, deps: CvDeps = {}): Promise<void> {
  const { intake, src } = read(input.intake);
  const reply = parseCvReply(String(input.reply ?? "").slice(0, 100_000));
  if (!reply.ok) throw new UserError(reply.error);
  try {
    await withDefaults(deps).save(ctx, intake, src, reply.value);
  } catch (e) {
    if (e instanceof HuntUpstreamError) throw new UserError(`${e.message} Check you pasted the reply to this request.`);
    throw e;
  }
}

/** Store a CV file as any upload (private, with the same limits) and return its text for the form. No draft is made. */
export async function readCvFile(ctx: Ctx, file: File): Promise<string> {
  const { text } = await storeCv(ctx, file);
  if (text === null) throw new UserError("We could not find any text in this file. It may be a scanned image. Paste the text instead.");
  return text;
}

/** The text of the CV the candidate uploaded last, if it had any. */
export async function lastCvText(ctx: Ctx): Promise<string | null> {
  const res = await ctx.supabase.from("cv_documents").select("extracted_text").eq("user_id", ctx.userId).eq("parse_status", "parsed")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (res.error) throw new Error("load CV text: " + res.error.message);
  return (res.data?.extracted_text as string | null | undefined) ?? null;
}

/** What the page needs to say which AI will write the CV, and whether the free build is left. */
export async function getCvBuildState(ctx: Ctx): Promise<CvBuildState> {
  const [account, connections, profile, engine, hosted] = await Promise.all([
    ctx.supabase.from("accounts").select("free_cv_builds_used, free_cv_build_bonus, hosted_ai_agreed_at, hosted_ai_agreed_providers").eq("user_id", ctx.userId).maybeSingle(),
    byokEnabled() ? listAiConnections(ctx) : [],
    getProfileState(ctx),
    hostedEngine(),
    hostedEnabled(),
  ]);
  if (account.error) throw new Error("load CV builds: " + account.error.message);
  const own = pickConnection(connections);
  return {
    hosted,
    used: account.data?.free_cv_builds_used ?? 0,
    allowed: FREE_CV_BUILDS + (account.data?.free_cv_build_bonus ?? 0),
    agreed: agreedTo(account.data, engine.provider),
    hostedAs: hostedCopy(engine),
    ownEngine: own ? engineName(own.provider, own.default_model) : null,
    hasDraft: !!profile.draft,
    fullName: (profile.draft ?? profile.approved)?.data.full_name ?? "",
  };
}
