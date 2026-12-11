import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests of the candidate journey. They run against the LOCAL app and
 * LOCAL Supabase only (npx supabase start, then npm run test:e2e); each run
 * creates fresh synthetic users, so no real data is touched.
 */
// E2E_PORT lets a second checkout run its own app without reusing another one's server.
const port = process.env.E2E_PORT ?? "3000";

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run dev -- -p ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
