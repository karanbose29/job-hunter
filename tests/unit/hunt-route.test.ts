/** POST /api/hunt/prepare: who may call it, what it accepts and which status each outcome gets. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.hoisted(() => vi.fn());
const prepare = vi.hoisted(() => vi.fn());
const adapt = vi.hoisted(() => vi.fn());
const batch = vi.hoisted(() => vi.fn());
const record = vi.hoisted(() => vi.fn());
vi.mock("@/lib/usage", async (original) => ({ ...(await original<typeof import("@/lib/usage")>()), record }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser } }) }));
vi.mock("@/lib/services/hunt", async (original) => ({
  ...(await original<typeof import("@/lib/services/hunt")>()), prepareApplicationPackage: prepare, adaptApplicationPackage: adapt, runBatchHunt: batch,
}));
import { POST } from "@/app/api/hunt/prepare/route";
import { HuntUpstreamError, QuotaExceededError } from "@/lib/services/hunt";
import { UserError } from "@/lib/services/types";

const USER = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request("https://job-hunter.test/api/hunt/prepare", {
  method: "POST", headers: { host: "job-hunter.test", "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
}));

beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: USER } } });
});

describe("POST /api/hunt/prepare", () => {
  it("prepares one job, or a batch when no job is named", async () => {
    prepare.mockResolvedValue({ status: "prepared" });
    batch.mockResolvedValue({ processed: 2 });
    const one = await post({ jobId: JOB, providerOverride: "gemini" }, { origin: "https://job-hunter.test" });
    expect([one.status, await one.json()]).toEqual([200, { status: "prepared" }]);
    expect(one.headers.get("cache-control")).toContain("no-store");
    expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ userId: USER }), expect.objectContaining({ jobId: JOB, providerOverride: "gemini" }));
    const many = await post({ batchLimit: 3 });
    expect([many.status, await many.json()]).toEqual([200, { processed: 2 }]);
    expect(batch).toHaveBeenCalledWith(expect.objectContaining({ userId: USER }), { limit: 3 });
  });

  it("adapts a similar package when one is named", async () => {
    const donorApplicationId = "33333333-3333-4333-8333-333333333333";
    adapt.mockResolvedValue({ status: "prepared" });
    expect((await post({ jobId: JOB, donorApplicationId })).status).toBe(200);
    expect(adapt).toHaveBeenCalledWith(expect.objectContaining({ userId: USER }), expect.objectContaining({ targetJobId: JOB, donorApplicationId }));
    expect((await post({ donorApplicationId })).status).toBe(400);
    expect((await post({ jobId: JOB, donorApplicationId: "nope" })).status).toBe(400);
    expect(adapt).toHaveBeenCalledTimes(1);
    expect(prepare).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });

  it("counts how each preparation went, in fixed words only", async () => {
    const donorApplicationId = "33333333-3333-4333-8333-333333333333";
    prepare.mockResolvedValueOnce({ status: "prepared" }).mockResolvedValueOnce({ status: "handoff" }).mockRejectedValueOnce(new QuotaExceededError(5, 5, "2027-01-01")).mockRejectedValueOnce(new UserError("Job text that must stay here"));
    adapt.mockResolvedValue({ status: "prepared" });
    batch.mockResolvedValue({ processed: 2 });
    for (let i = 0; i < 4; i++) await post({ jobId: JOB });
    await post({ jobId: JOB, donorApplicationId });
    await post({ batchLimit: 2 });
    expect(record.mock.calls).toEqual([["new", "prepared"], ["new", "by_hand"], ["new", "limit"], ["new", "refused"], ["adapted", "prepared"], ["batch", "prepared"]].map(([how, result]) => [USER, "draft_prepared", { how, result }]));
  });

  it("refuses signed-out, cross-site and malformed calls before doing anything", async () => {
    expect((await post({}, { origin: "https://elsewhere.test" })).status).toBe(403);
    // Sandboxed pages and some redirects send the word "null".
    expect((await post({}, { origin: "null" })).status).toBe(403);
    expect((await post("a=1", { "content-type": "application/x-www-form-urlencoded" })).status).toBe(415);
    expect((await post("not json")).status).toBe(400);
    for (const bad of [{ batchLimit: 6 }, { jobId: "nope" }, { providerOverride: "unknown" }]) expect((await post(bad)).status).toBe(400);
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await post({ jobId: JOB })).status).toBe(401);
    expect(prepare).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });

  it("answers 429 when the runs are used up, 422 when the provider fails, and hides unexpected errors", async () => {
    prepare.mockRejectedValueOnce(new QuotaExceededError(25, 25, "2027-01-01T00:00:00.000Z"));
    const quota = await post({ jobId: JOB });
    expect(quota.status).toBe(429);
    expect(await quota.json()).toMatchObject({ runs: 25, cap: 25, resetsAt: "2027-01-01T00:00:00.000Z" });
    prepare.mockRejectedValueOnce(new HuntUpstreamError("The provider did not answer in time. Try again.", "timeout"));
    const upstream = await post({ jobId: JOB });
    expect([upstream.status, (await upstream.json()).kind]).toEqual([422, "timeout"]);
    prepare.mockRejectedValueOnce(new UserError("Job not found."));
    expect((await post({ jobId: JOB })).status).toBe(404);
    vi.spyOn(console, "error").mockImplementation(() => {});
    prepare.mockRejectedValueOnce(new Error("database detail"));
    const odd = await post({ jobId: JOB });
    expect(odd.status).toBe(500);
    expect(await odd.text()).not.toContain("database detail");
  });
});
