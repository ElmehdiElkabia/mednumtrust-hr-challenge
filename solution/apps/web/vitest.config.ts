import path from "node:path";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: {
      "@contracts": path.resolve(root, "../../contracts"),
      "@": path.resolve(root, "src"),
      // `server-only` throws outside the React server runtime; tests run in plain Node.
      "server-only": path.resolve(root, "tests/support/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    // Integration and e2e suites share one database; run files one by one.
    fileParallelism: false,
  },
});
