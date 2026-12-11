import { test, expect } from "@playwright/test";

test("the health check is public, uncached and reports auth and database", async ({ request }) => {
  const res = await request.get("/health", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const body = await res.json();
  expect(body).toEqual({ ok: true, checks: { auth: true, database: true }, version: expect.any(String) });
});
