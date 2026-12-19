/** The Hunt page's parts as a candidate first sees them, and the ordering and labels behind them. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/hunt/actions", () => ({ confirmInferredAnswer: vi.fn(), trackFoundAction: vi.fn(), checkQuestionsAction: vi.fn() }));

import { AnswerMemory } from "@/components/hunt/AnswerMemory";
import { FailureNotice } from "@/components/hunt/FailureNotice";
import { PrepareButton } from "@/components/hunt/PrepareButton";
import { HuntBar, type HuntBarProps } from "@/components/hunt/HuntBar";
import { engineName } from "@/lib/ai/providers";
import { reviewOrder, safeLink, sourceBadge } from "@/lib/services/hunt-page";
import type { SavedAnswer } from "@/lib/services/prep";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const bar = (p: Partial<HuntBarProps> = {}) =>
  renderToStaticMarkup(<HuntBar engine="Gemini 3.5 Flash-Lite" keyRejected={false} quota={{ cap: 25, remaining: 22, resets: "1 January" }} matches={9} {...p} />);
const answer = (question: string, confidence: SavedAnswer["confidence"], a = "Yes."): SavedAnswer =>
  ({ id: question, question, answer: a, fact_ids: [], confidence, created_at: "", updated_at: "" });

describe("the agent bar", () => {
  it("names the connected model, the runs left and how many matches a run takes", () => {
    const html = bar();
    expect(text(html)).toContain("Connected Gemini 3.5 Flash-Lite");
    expect(text(html)).toContain("22 of 25 runs left this month");
    expect(text(html)).toContain("Run Hunt on top 5 by fit");
    expect(html).not.toContain("disabled");
  });
  it("offers only what the runs and matches allow", () => {
    expect(text(bar({ quota: { cap: 25, remaining: 2, resets: "" } }))).toContain("Run Hunt on top 2 by fit");
    expect(text(bar({ matches: 1 }))).toContain("Run Hunt on top match by fit");
    const none = bar({ quota: { cap: 25, remaining: 0, resets: "1 January" } });
    expect(none).toContain("disabled");
    expect(text(none)).toContain("they reset on 1 January");
  });
  it("without a key points to Settings and says what still works; a rejected key says so", () => {
    const html = bar({ engine: null });
    expect(html).toContain('href="/account#ai-engine"');
    expect(text(html)).toContain("own AI app");
    expect(html).not.toContain("Run Hunt");
    expect(text(bar({ engine: null, keyRejected: true }))).toContain("rejected your key");
  });
  it("names each provider's model once", () => {
    expect(engineName("gemini", "gemini-3.5-flash-lite")).toBe("Gemini 3.5 Flash-Lite");
    expect(engineName("openai", "gpt-6-luna")).toBe("OpenAI GPT-6 Luna");
    expect(engineName("openrouter", "x/y")).toBe("OpenRouter x/y");
  });
});

describe("preparing one match", () => {
  const donor = { donorApplicationId: "a", donorCompany: "Beta Pay", donorTitle: "Product Manager", similarityPct: 86 };
  const button = (p: object = {}) => renderToStaticMarkup(<PrepareButton foundId="f" jobId={null} title="Product Lead" {...p} />);
  it("offers to adapt a similar package first, then a fresh run", () => {
    const html = button({ donor });
    expect(text(html)).toMatch(/86% similar to your Beta Pay package.*Adapt from Beta Pay for Product Lead.*Generate Fresh for Product Lead/);
    expect(html.match(/btn-primary/g)).toHaveLength(1);
    expect(html).toMatch(/btn-primary">Adapt/);
    expect(text(button({ donor, fresh: false }))).not.toContain("Generate Fresh");
  });
  it("is one Prepare button without one", () => {
    expect(text(button())).toContain("Prepare Product Lead");
    expect(text(button())).not.toContain("similar");
  });
  it("counts part runs, and does not offer a batch on less than one", () => {
    expect(text(bar({ quota: { cap: 25, remaining: 22.75, resets: "" } }))).toContain("22.75 of 25 runs left this month");
    expect(text(bar({ quota: { cap: 25, remaining: 2.75, resets: "" } }))).toContain("Run Hunt on top 2 by fit");
    expect(bar({ quota: { cap: 25, remaining: 0.75, resets: "" } })).toContain("disabled");
  });
});

describe("failures", () => {
  it("shows the server's reason, and for a provider failure where to fix the key", () => {
    expect(text(renderToStaticMarkup(<FailureNotice failure={{ status: 429, message: "You have used all 25 agent runs for this month." }} />))).toContain("all 25 agent runs");
    const provider = renderToStaticMarkup(<FailureNotice failure={{ status: 422, message: "Your AI provider rejected the key." }} />);
    expect(provider).toContain('href="/account#ai-engine"');
    expect(text(provider)).toContain("was not counted");
  });
});

describe("answer memory", () => {
  it("puts drafted answers first, marked for review and not yet copyable", () => {
    const ordered = reviewOrder([answer("B", "verified"), answer("Z", "inferred"), answer("A", "verified")]);
    expect(ordered.map((a) => a.question)).toEqual(["Z", "A", "B"]);
    const drafted = text(renderToStaticMarkup(<AnswerMemory answers={[answer("Z", "inferred", "I can start in [weeks].")]} />));
    expect(drafted).toContain("AI Inferred: Review");
    expect(drafted).toContain("Confirm and save to memory");
    expect(drafted).toContain("Fill in before using: [weeks]");
    expect(drafted).not.toContain("Copy answer");
    const own = text(renderToStaticMarkup(<AnswerMemory answers={[answer("A", "verified")]} />));
    expect(own).toContain("Verified");
    expect(own).toContain("Copy answer");
  });
});

describe("queue labels", () => {
  it("says where a posting came from and links only to safe pages", () => {
    const row = { from_catalog: false, source_type: "manual", job_sources: null };
    expect(sourceBadge({ ...row, from_catalog: true, source_type: "catalog" })).toBe("Catalog");
    expect(sourceBadge({ ...row, job_sources: { provider: "rss" } })).toBe("RSS alert");
    expect(sourceBadge({ ...row, job_sources: { provider: "lever" } })).toBe("Company board");
    expect(sourceBadge(row)).toBe("Shared");
    expect(safeLink("javascript:alert(1)")).toBeNull();
    expect(safeLink(null)).toBeNull();
    expect(safeLink("https://jobs.example.com/1")).toBe("https://jobs.example.com/1");
  });
});
