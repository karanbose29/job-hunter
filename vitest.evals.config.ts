import { defineConfig } from "vitest/config";
import path from "node:path";

/** npm run eval: calls the real AI and costs money. Never part of npm test or CI. See evals/README.md. */
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src"), "server-only": path.resolve(import.meta.dirname, "tests/server-only-stub.ts") } },
  test: { include: ["evals/**/*.eval.ts"], testTimeout: 30 * 60_000, reporters: ["default"], disableConsoleIntercept: true },
});
