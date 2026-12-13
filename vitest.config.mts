import { defineConfig } from "vitest/config";

// Day bucketing uses the local timezone; pin it so snapshots are stable on
// every machine and in CI. Workers inherit this from the parent process.
process.env.TZ = "UTC";

export default defineConfig({
  resolve: {
    alias: { "@": import.meta.dirname },
  },
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
