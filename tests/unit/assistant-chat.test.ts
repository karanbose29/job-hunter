/** Ask Job Hunter: rules before AI, the AI fallback and its limits, and the Telegram adapter. Synthetic data only. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const getUser = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/anon", () => ({ anonClient: () => ({ rpc }), appUrl: (f: string) => f }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser } }) }));

import { parseIntent, QUICK_REPLIES, readSnapshot, type Snapshot } from "@/lib/assistant-chat";
import { handleAssistantMessage, type AssistantDeps, type AssistantStore } from "@/lib/services/assistant-chat";
import { UserError } from "@/lib/services/types";
import { POST as webhook } from "@/app/api/webhooks/telegram/route";
import { POST as chat } from "@/app/api/assistant/chat/route";

const USER = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-18T06:00:00Z");
const days = (n: number) => new Date(NOW.getTime() - n * 864e5).toISOString();
const SECRET = "s".repeat(40);

function snapshot(): Snapshot {
  const app = (id: string, stage: "preparing" | "applied" | "interviewing", over: Record<string, unknown> = {}) => ({
    id: `0000000${id}-0000-4000-8000-000000000000`, stage, stage_changed_at: days(4), follow_up_from: days(10), next_action: null, next_action_due: null,
    interview_at: null, awaiting_confirmation: false, job: { id: `9999999${id}-0000-4000-8000-000000000000`, title: `Analyst ${id}`, company: "Acme Synthetic" },
    follow_ups: 0, contacts: 1, drafts: 0, approved: 0, ...over,
  });
  return readSnapshot({
    today: "2026-12-18",
    apps: [app("1", "preparing"), app("2", "applied"), app("3", "applied", { follow_up_from: days(2) })],
    stage_counts: { preparing: 1, applied: 2 },
    tasks: [{ id: "77777777-0000-4000-8000-000000000000", title: "Call the recruiter", due_on: "2026-12-17", job: null }],
    watchlist: ["Lumen Labs"],
    watch_roles: [],
    remembered: [],
  });
}

function fakeStore(snap = snapshot()) {
  const saved: { role: string; body: string; intent?: string | null }[] = [];
  const store = {
    snapshot: vi.fn(async () => snap),
    company: vi.fn(async () => ({
      watched: false,
      contacts: [{ id: "c1", name: "Priya Example", title: "Engineer", company: "Razorpay", how_we_know: "Worked together at Lumen", strength: 3 }],
      applications: [{ id: "a1", stage: "saved" as const, job: { id: "j1", title: "Product Analyst", company: "Razorpay" } }],
      postings: [],
    })),
    save: vi.fn(async (m: { role: string; body: string; intent?: string | null }) => { saved.push(m); }),
  } satisfies AssistantStore;
  return { store, saved };
}

function ai(over: Partial<AssistantDeps> = {}) {
  const deps = {
    aiEnabled: vi.fn(() => true),
    claimAi: vi.fn(async () => ({ ok: true as const, provider: "gemini", model: "gemini-2.5-flash-lite" })),
    complete: vi.fn(async () => ({ provider: "gemini" as const, model: "m", raw: '{"reply":"Keep your notes short — two lines is enough."}', parsed: {} as never })),
    now: () => NOW,
    ...over,
  };
  return deps;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("parseIntent", () => {
  it.each([
    ["What's due today?", { kind: "brief" }],
    ["/brief", { kind: "brief" }],
    ["what should I do next", { kind: "brief" }],
    ["What's stalled?", { kind: "stalled" }],
    ["any follow-ups overdue?", { kind: "stalled" }],
    ["My watchlist", { kind: "watchlist" }],
    ["jobs at Razorpay?", { kind: "jobs_at", company: "Razorpay" }],
    ["Any open roles with Swiggy please", { kind: "jobs_at", company: "Swiggy" }],
    ["Who do I know at Razorpay Software Pvt Ltd?", { kind: "contacts_at", company: "Razorpay Software Pvt Ltd" }],
    ["contacts at CRED", { kind: "contacts_at", company: "CRED" }],
    ["Who do I know at", { kind: "contacts_at", company: "" }],
    ["help", { kind: "help" }],
  ])("%s", (text, intent) => expect(parseIntent(text)).toEqual(intent));

  it("leaves other questions to the AI", () => {
    expect(parseIntent("How should I answer a question about my notice period?")).toBeNull();
  });
});

describe("handleAssistantMessage: rules, no AI", () => {
  it("answers today's list from the board and saves both messages", async () => {
    const { store, saved } = fakeStore();
    const deps = ai();
    const r = await handleAssistantMessage({ userId: USER, text: "What's due today?", channel: "web" }, store, deps);
    expect(r.intentMatched).toBe("brief");
    expect(r.quickReplies).toEqual(QUICK_REPLIES.map((q) => q.trim()));
    // The overdue task, the follow-up on the quiet application, the stalled Ready card.
    expect(r.cards.map((c) => c.kind === "step" && c.title)).toEqual(["Call the recruiter", "Follow up on your application", "Prepare it, or close it"]);
    const follow = r.cards[1];
    expect(follow.kind === "step" && follow.href).toBe("/jobs/99999992-0000-4000-8000-000000000000?tab=prepare#messages");
    expect(follow.kind === "step" && follow.draft).toMatch(/^Subject: Following up: Analyst 2 application/);
    expect(r.replyText).toBe("3 things need you today.");
    expect(saved.map((m) => [m.role, m.intent ?? null])).toEqual([["user", null], ["assistant", "brief"]]);
    expect(deps.claimAi).not.toHaveBeenCalled();
    expect(deps.complete).not.toHaveBeenCalled();
  });

  it("lists stalled cards and overdue follow-ups only", async () => {
    const { store } = fakeStore();
    const deps = ai();
    const r = await handleAssistantMessage({ userId: USER, text: "what's stalled", channel: "telegram" }, store, deps);
    expect(r.intentMatched).toBe("stalled");
    expect(r.replyText).toBe("1 card in Ready for 3 days or more, and 1 application due a follow-up.");
    expect(r.cards).toHaveLength(2);
    expect(deps.complete).not.toHaveBeenCalled();
  });

  it("finds people at a company by its normalised name, with a request to copy", async () => {
    const { store } = fakeStore();
    const r = await handleAssistantMessage({ userId: USER, text: "Who do I know at Razorpay Pvt. Ltd.?", channel: "web" }, store, ai());
    expect(store.company).toHaveBeenCalledWith("razorpay");
    expect(r.intentMatched).toBe("contacts_at");
    expect(r.replyText).toBe("You know 1 person at Razorpay Pvt. Ltd, where you have Product Analyst on your board.");
    const c = r.cards[0];
    expect(c.kind).toBe("contact");
    expect(c.kind === "contact" && c.draft).toContain("We worked together at Lumen. I'm interested in the Product Analyst role at Razorpay.");
    expect(store.snapshot).not.toHaveBeenCalled();
  });

  it("asks which company when none is given, without reading anything", async () => {
    const { store } = fakeStore();
    const r = await handleAssistantMessage({ userId: USER, text: "Who do I know at", channel: "telegram" }, store, ai());
    expect(r.replyText).toMatch(/^Which company\?/);
    expect(store.company).not.toHaveBeenCalled();
  });

  it("refuses an empty or over-long message before saving anything", async () => {
    const { store } = fakeStore();
    await expect(handleAssistantMessage({ userId: USER, text: "   ", channel: "web" }, store, ai())).rejects.toBeInstanceOf(UserError);
    await expect(handleAssistantMessage({ userId: USER, text: "x".repeat(501), channel: "web" }, store, ai())).rejects.toBeInstanceOf(UserError);
    expect(store.save).not.toHaveBeenCalled();
  });
});

describe("handleAssistantMessage: AI fallback", () => {
  const QUESTION = "How should I answer a question about my notice period?";

  it("asks the AI only when no rule matches, with a compact summary and little output", async () => {
    const { store, saved } = fakeStore();
    const deps = ai();
    const r = await handleAssistantMessage({ userId: USER, text: QUESTION, channel: "web" }, store, deps);
    expect(r).toEqual({ replyText: "Keep your notes short, two lines is enough.", cards: [], intentMatched: "ai", quickReplies: expect.any(Array) });
    expect(deps.claimAi).toHaveBeenCalledWith(USER);
    const call = vi.mocked(deps.complete).mock.calls[0] as unknown as [{ userPrompt: string; maxTokens: number; noThinking: boolean; effort: string; meter: unknown }];
    const sent = call[0];
    expect(sent).toMatchObject({ maxTokens: 400, noThinking: true, effort: "low", meter: { kind: "assistant", units: 0 } });
    expect(sent.userPrompt).toContain("Applications by stage: Ready: 1, Applied: 2");
    expect(sent.userPrompt).toContain(QUESTION);
    expect(saved.at(-1)?.intent).toBe("ai");
  });

  it.each(["paused", "busy", "limit", "consent"])("falls back to the four shortcuts when the pool says %s", async (reason) => {
    const { store, saved } = fakeStore();
    const deps = ai({ claimAi: vi.fn(async () => ({ ok: false as const, reason })) });
    const r = await handleAssistantMessage({ userId: USER, text: QUESTION, channel: "telegram" }, store, deps);
    expect(r.intentMatched).toBe("none");
    expect(r.quickReplies).toHaveLength(4);
    expect(r.replyText).toMatch(/^I can't answer that one yet\./);
    expect(deps.complete).not.toHaveBeenCalled();
    expect(saved.at(-1)?.intent).toBe("none");
  });

  it("falls back to the shortcuts when the AI is off, fails or replies badly", async () => {
    const off = ai({ aiEnabled: vi.fn(() => false) });
    expect((await handleAssistantMessage({ userId: USER, text: QUESTION, channel: "web" }, fakeStore().store, off)).intentMatched).toBe("none");
    expect(off.claimAi).not.toHaveBeenCalled();
    const fails = ai({ complete: vi.fn(async () => { throw new Error("provider down"); }) });
    expect((await handleAssistantMessage({ userId: USER, text: QUESTION, channel: "web" }, fakeStore().store, fails)).intentMatched).toBe("none");
    const junk = ai({ complete: vi.fn(async () => ({ provider: "gemini" as const, model: "m", raw: "not json", parsed: {} as never })) });
    expect((await handleAssistantMessage({ userId: USER, text: QUESTION, channel: "web" }, fakeStore().store, junk)).intentMatched).toBe("none");
  });
});

describe("POST /api/webhooks/telegram", () => {
  const sendMessage = vi.fn();
  const call = (body: unknown, secret: string | null = "hook-secret") => webhook(new Request("https://job-hunter.test/api/webhooks/telegram", {
    method: "POST", headers: { "content-type": "application/json", ...(secret === null ? {} : { "x-telegram-bot-api-secret-token": secret }) }, body: JSON.stringify(body),
  }));
  const msg = (text: string, chatId = 4242) => ({ update_id: 1, message: { message_id: 1, chat: { id: chatId, type: "private" }, text } });
  const sent = () => sendMessage.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string) as { chat_id: string; text: string });

  beforeEach(() => {
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "hook-secret");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:token");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "JobHunterTestBot");
    vi.stubEnv("CRON_SECRET", SECRET);
    vi.stubEnv("ASSISTANT_AI_ENABLED", "");
    sendMessage.mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", sendMessage);
  });

  it("refuses a missing or wrong secret with 401 and touches nothing", async () => {
    expect((await call(msg("hi"), null)).status).toBe(401);
    expect((await call(msg("hi"), "wrong-secret")).status).toBe(401);
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "");
    expect((await call(msg("hi"), "")).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("links the chat with /start and a valid code", async () => {
    rpc.mockResolvedValue({ data: "linked", error: null });
    const res = await call(msg(`/start ${"ab".repeat(16)}`));
    expect([res.status, (await res.json()).result]).toEqual([200, "linked"]);
    expect(rpc).toHaveBeenCalledWith("bot_link_chat", { p_secret: SECRET, p_provider: "telegram", p_code: "ab".repeat(16), p_chat_id: "4242" });
    expect(sendMessage.mock.calls[0][0]).toBe("https://api.telegram.org/bot123:token/sendMessage");
    expect(sent()[0]).toMatchObject({ chat_id: "4242", text: expect.stringMatching(/^Linked\./) });
  });

  it("says an expired or unknown code did not work, and links nothing", async () => {
    rpc.mockResolvedValueOnce({ data: "expired", error: null }).mockResolvedValueOnce({ data: "invalid", error: null });
    expect((await (await call(msg(`/start ${"cd".repeat(16)}`))).json()).result).toBe("expired");
    expect((await (await call(msg("/start nonsense"))).json()).result).toBe("invalid");
    expect(sent().map((m) => m.text)).toEqual([
      "That link has expired. Open https://job-hunter.test/account#channels and choose Connect Telegram again.",
      "That link didn't work. Open https://job-hunter.test/account#channels and choose Connect Telegram for a new one.",
    ]);
  });

  it("points an unlinked chat to Settings", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect((await (await call(msg("What's due today?"))).json()).result).toBe("not_linked");
    expect(rpc).toHaveBeenCalledWith("bot_chat_user", { p_secret: SECRET, p_provider: "telegram", p_chat_id: "4242" });
    expect(sent()[0].text).toContain("https://job-hunter.test/account#channels");
  });

  it("answers a linked chat through the shared brain and saves the conversation", async () => {
    rpc.mockImplementation(async (fn: string) => {
      if (fn === "bot_chat_user") return { data: USER, error: null };
      if (fn === "bot_assistant_snapshot") return { data: snapshot(), error: null };
      return { data: null, error: null };
    });
    expect((await (await call(msg("What's stalled?"))).json()).result).toBe("answered");
    expect(rpc).toHaveBeenCalledWith("bot_save_message", expect.objectContaining({ p_user: USER, p_channel: "telegram", p_role: "user", p_body: "What's stalled?" }));
    expect(rpc).toHaveBeenCalledWith("bot_save_message", expect.objectContaining({ p_role: "assistant", p_intent: "stalled" }));
    const out = sent()[0];
    expect(out.text).toMatch(/^1 card in Ready for 3 days or more/);
    expect(out.text).toContain("https://job-hunter.test/hunt?view=ready&job=99999991-0000-4000-8000-000000000000");
  });

  it("ignores group chats and updates without text", async () => {
    expect((await (await call({ message: { chat: { id: -1, type: "group" }, text: "hi" } })).json()).result).toBe("ignored");
    expect((await (await call({ edited_message: {} })).json()).result).toBe("ignored");
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("POST /api/assistant/chat", () => {
  const post = (body: unknown) => chat(new Request("https://job-hunter.test/api/assistant/chat", {
    method: "POST", headers: { host: "job-hunter.test", origin: "https://job-hunter.test", "content-type": "application/json" }, body: JSON.stringify(body),
  }));

  it("needs a signed-in candidate", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await post({ text: "What's due today?" })).status).toBe(401);
  });

  it("refuses requests from another site", async () => {
    const res = await chat(new Request("https://job-hunter.test/api/assistant/chat", {
      method: "POST", headers: { host: "job-hunter.test", origin: "https://evil.test", "content-type": "application/json" }, body: "{}",
    }));
    expect(res.status).toBe(403);
  });
});

describe("Telegram send failures", () => {
  it("keeps the link and answers 200 when Telegram refuses the reply, so it is not sent again", async () => {
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "hook-secret");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:token");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "JobHunterTestBot");
    vi.stubEnv("CRON_SECRET", SECRET);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 502 })));
    rpc.mockResolvedValue({ data: "linked", error: null });
    const res = await webhook(new Request("https://job-hunter.test/api/webhooks/telegram", {
      method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "hook-secret" },
      body: JSON.stringify({ message: { chat: { id: 7, type: "private" }, text: `/start ${"ef".repeat(16)}` } }),
    }));
    expect([res.status, (await res.json()).result]).toEqual([200, "linked"]);
  });
});
