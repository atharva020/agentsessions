// Contract for the ccusage JSON we depend on (pinned v20.1.3). If a version
// bump changes the shape, this fails before the app does. Regenerate the
// fixtures with scripts/fixtures-oracle.mjs after bumping.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ccusageSessions } from "./helpers";

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(path.resolve(__dirname, "..", "fixtures", "ccusage", name), "utf8"),
  );

const TOKEN_FIELDS = [
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheCreationTokens",
  "totalTokens",
  "totalCost",
] as const;

describe("ccusage session --json", () => {
  it("has session rows and totals", () => {
    const json = fixture("session.json");
    expect(Array.isArray(json.session)).toBe(true);
    for (const f of TOKEN_FIELDS) expect(typeof json.totals[f]).toBe("number");
  });

  it("rows carry agent, period, tokens and per-model cost", () => {
    for (const row of fixture("session.json").session) {
      expect(typeof row.agent).toBe("string");
      expect(typeof row.period).toBe("string");
      for (const f of TOKEN_FIELDS) expect(typeof row[f]).toBe("number");
      for (const m of row.modelBreakdowns) {
        expect(typeof m.modelName).toBe("string");
        expect(typeof m.cost).toBe("number");
      }
    }
  });

  it("keys Claude sessions by session id and Codex by path under sessions/", () => {
    const periods = ccusageSessions().map((r) => `${r.agent}:${r.period}`);
    expect(periods).toContain("claude:11111111-1111-4111-8111-111111111111");
    expect(periods).toContain(
      "codex:2026/12/04/rollout-2026-12-04T08-00-00-0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee",
    );
  });
});

describe("ccusage daily --json --by-agent", () => {
  it("has per-day rows with per-agent breakdowns", () => {
    const json = fixture("daily.json");
    expect(json.daily.length).toBeGreaterThan(0);
    for (const day of json.daily) {
      expect(day.period).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const a of day.agents) {
        expect(typeof a.agent).toBe("string");
        expect(typeof a.totalCost).toBe("number");
      }
    }
  });
});
