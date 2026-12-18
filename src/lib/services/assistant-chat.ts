import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runHostedCompletion } from "@/lib/ai/byok-router";
import { hostedEnabled, readEngine } from "@/lib/ai/hosted";
import {
  AI_SYSTEM_PROMPT, aiUserPrompt, attentionCount, briefReply, contactsAtReply, employerOf, helpReply, jobsAtReply, parseIntent, pipelineSummary,
  quickReplies, readAiReply, readCompany, readSnapshot, shortcutsReply, stalledReply, TEXT_MAX, unmatchedLabel, watchlistReply,
  type AssistantReply, type Card, type Channel, type CompanyFacts, type IntentLabel, type Snapshot,
} from "@/lib/assistant-chat";
import { anonClient } from "@/lib/supabase/anon";
import { UserError, type Ctx } from "./types";

export type { AssistantReply, Card, Channel } from "@/lib/assistant-chat";

/**
 * Ask Job Hunter's one brain. Every channel (the web messenger, the Telegram bot, later WhatsApp)
 * hands it the candidate's message and shows what comes back. Rules answer first, from the
 * candidate's own board and at no cost; the AI answers only what no rule matched, and only when
 * it is switched on.
 */

/** Where the brain reads the candidate's data and keeps the conversation. One per channel kind. */
export type AssistantStore = {
  snapshot(): Promise<Snapshot>;
  /** What the candidate has at one employer (by its key), or null when the key is empty. */
  company(key: string): Promise<CompanyFacts | null>;
  save(m: { role: "user" | "assistant"; body: string; cards?: Card[]; intent?: IntentLabel | null }): Promise<void>;
};

export type AiClaim = { ok: true; provider?: string; model?: string } | { ok: false; reason: string };
export type AssistantDeps = {
  /** Whether the AI may answer at all on this deployment. */
  aiEnabled?: () => boolean | Promise<boolean>;
  claimAi?: (userId: string) => Promise<AiClaim>;
  complete?: typeof runHostedCompletion;
  now?: () => Date;
};

/** The assistant's AI answers only when ASSISTANT_AI_ENABLED=1 and Job Hunter's AI is set up. It is paid, so off by default. */
export const assistantAiEnabled = async () => process.env.ASSISTANT_AI_ENABLED === "1" && await hostedEnabled();

function cronSecret() {
  const s = process.env.CRON_SECRET;
  if (!s || s.length < 32) throw new Error("CRON_SECRET is not set");
  return s;
}

async function claimAiDb(userId: string): Promise<AiClaim> {
  const res = await anonClient().rpc("assistant_ai_claim", { p_secret: cronSecret(), p_user: userId });
  if (res.error) throw new Error("claim assistant ai: " + res.error.message);
  return res.data as AiClaim;
}

/** Short answers, little thinking: an answer costs a fraction of a cent. */
const AI_MAX_TOKENS = 400;

async function aiAnswer(userId: string, text: string, snapshot: () => Promise<Snapshot>, d: Required<AssistantDeps>): Promise<AssistantReply> {
  if (!(await d.aiEnabled())) return shortcutsReply();
  let claim: AiClaim;
  try {
    claim = await d.claimAi(userId);
  } catch (e) {
    console.error("[assistant ai claim]", e instanceof Error ? e.message.slice(0, 120) : "unknown");
    return shortcutsReply();
  }
  // Paused from /admin, over the shared daily or monthly limit, this candidate's 15 a day, or not
  // agreed to Job Hunter's AI: the shortcuts instead.
  if (!claim.ok) return shortcutsReply();
  try {
    const res = await d.complete({
      systemPrompt: AI_SYSTEM_PROMPT, userPrompt: aiUserPrompt(pipelineSummary(await snapshot(), d.now()), text),
      maxTokens: AI_MAX_TOKENS, noThinking: true, effort: "low",
      engine: readEngine(claim) ?? undefined, meter: { kind: "assistant", units: 0 },
    });
    const answer = readAiReply(res.raw);
    if (!answer) return shortcutsReply();
    return { replyText: answer, cards: [], intentMatched: "ai", quickReplies: quickReplies() };
  } catch (e) {
    console.error("[assistant ai failed]", e instanceof Error ? e.name : "unknown");
    return shortcutsReply();
  }
}

/**
 * Save the candidate's message, answer it, save the answer, and return it for the channel to show.
 * Throws UserError for a message that is empty or too long.
 */
export async function handleAssistantMessage(input: { userId: string; text: string; channel: Channel }, store: AssistantStore, deps: AssistantDeps = {}): Promise<AssistantReply> {
  const d: Required<AssistantDeps> = { aiEnabled: assistantAiEnabled, claimAi: claimAiDb, complete: runHostedCompletion, now: () => new Date(), ...deps };
  const text = input.text.replace(/\s+/g, " ").trim();
  if (!text) throw new UserError("Type a question first.");
  if (text.length > TEXT_MAX) throw new UserError(`Keep it to ${TEXT_MAX} characters.`);
  await store.save({ role: "user", body: text });

  // The snapshot is read once, and only when an answer needs it.
  let snap: Promise<Snapshot> | null = null;
  const snapshot = () => (snap ??= store.snapshot());
  const intent = parseIntent(text);
  let out: AssistantReply;
  switch (intent?.kind) {
    case "help": out = helpReply(); break;
    case "brief": out = briefReply(await snapshot(), d.now()); break;
    case "stalled": out = stalledReply(await snapshot(), d.now()); break;
    case "watchlist": out = watchlistReply(await snapshot(), d.now()); break;
    case "jobs_at": out = jobsAtReply(intent.company, intent.company ? await store.company(employerOf(intent.company)) : null); break;
    case "contacts_at": out = contactsAtReply(intent.company, intent.company ? await store.company(employerOf(intent.company)) : null); break;
    default:
      // A label only (never the words), so the questions rules miss can be counted from the logs.
      console.info("[assistant unmatched]", unmatchedLabel(text));
      out = await aiAnswer(input.userId, text, snapshot, d);
  }
  await store.save({ role: "assistant", body: out.replyText, cards: out.cards, intent: out.intentMatched });
  return out;
}

// ---------- stores ----------

const failed = (what: string, e: { message: string }) => new Error(`${what}: ${e.message}`);

/** The signed-in candidate on the web: their own session, RLS on every read and write. */
export function userStore(ctx: Ctx): AssistantStore {
  return {
    async snapshot() {
      const res = await ctx.supabase.rpc("my_assistant_snapshot");
      if (res.error) throw failed("load assistant snapshot", res.error);
      return readSnapshot(res.data);
    },
    async company(key) {
      if (!key) return null;
      const res = await ctx.supabase.rpc("my_assistant_company", { p_key: key });
      if (res.error) throw failed("load company", res.error);
      return res.data ? readCompany(res.data) : null;
    },
    async save(m) {
      const res = await ctx.supabase.from("assistant_messages").insert({
        user_id: ctx.userId, channel: "web", role: m.role, body_text: m.body.slice(0, 4000), structured_cards: m.cards ?? [], intent_matched: m.intent ?? null,
      });
      if (res.error) {
        if (/message limit reached/.test(res.error.message)) throw new UserError("That's a lot of questions for one day. Try again tomorrow.");
        throw failed("save message", res.error);
      }
    },
  };
}

/** A linked chat on a messaging app: no session, so through the bot_ functions and the cron secret. */
export function botStore(userId: string, channel: Exclude<Channel, "web">, deps: { anon?: SupabaseClient; secret?: string } = {}): AssistantStore {
  const anon = () => deps.anon ?? anonClient();
  const secret = () => deps.secret ?? cronSecret();
  return {
    async snapshot() {
      const res = await anon().rpc("bot_assistant_snapshot", { p_secret: secret(), p_user: userId });
      if (res.error) throw failed("load assistant snapshot", res.error);
      return readSnapshot(res.data);
    },
    async company(key) {
      if (!key) return null;
      const res = await anon().rpc("bot_assistant_company", { p_secret: secret(), p_user: userId, p_key: key });
      if (res.error) throw failed("load company", res.error);
      return res.data ? readCompany(res.data) : null;
    },
    async save(m) {
      const res = await anon().rpc("bot_save_message", {
        p_secret: secret(), p_user: userId, p_channel: channel, p_role: m.role, p_body: m.body.slice(0, 4000), p_cards: m.cards ?? [], p_intent: m.intent ?? null,
      });
      if (res.error) {
        if (/message limit reached/.test(res.error.message)) throw new UserError("That's a lot of questions for one day. Try again tomorrow.");
        throw failed("save message", res.error);
      }
    },
  };
}

// ---------- the web messenger's extras ----------

export type StoredMessage = { id: string; role: "user" | "assistant"; body_text: string; structured_cards: Card[]; channel: Channel; created_at: string };

/** The last messages on any channel, oldest first, for the panel to open on. */
export async function recentMessages(ctx: Ctx, limit = 30): Promise<StoredMessage[]> {
  const res = await ctx.supabase.from("assistant_messages").select("id, role, body_text, structured_cards, channel, created_at")
    .eq("user_id", ctx.userId).order("created_at", { ascending: false }).limit(limit);
  if (res.error) throw failed("load messages", res.error);
  return ((res.data ?? []) as StoredMessage[]).reverse();
}

/** The number on the launcher. Never throws: the launcher shows without it. */
export async function attention(ctx: Ctx, now = new Date()): Promise<number> {
  try {
    return attentionCount(await userStore(ctx).snapshot(), now);
  } catch (e) {
    console.error("[assistant attention]", e instanceof Error ? e.message.slice(0, 120) : "unknown");
    return 0;
  }
}
