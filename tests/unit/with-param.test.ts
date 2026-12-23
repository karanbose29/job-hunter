import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { withParam } = await import("@/lib/action");

describe("withParam", () => {
  it("adds the message and replaces an old one", () => {
    expect(withParam("/account?ok=old", "err", "Try again.")).toBe("/account?err=Try+again.");
  });
  it("keeps a #section at the end", () => {
    expect(withParam("/account#insiders", "ok", "Saved.")).toBe("/account?ok=Saved.#insiders");
    expect(withParam("/contacts?view=table#x", "ok", "Done")).toBe("/contacts?view=table&ok=Done#x");
  });
});
