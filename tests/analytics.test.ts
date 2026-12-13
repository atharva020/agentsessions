// The query layer and source selection: every number on the Analytics page
// comes from buildAnalytics over (sessions, usage report).
import { describe, expect, it } from "vitest";
import { listAllSessions } from "@/lib/agents";
import { buildAnalytics, UNATTRIBUTED } from "@/lib/query/analytics";
import { CCUSAGE_VERSION } from "@/lib/usage/ccusage";
import { getUsageReport, localUsageReport, sinceDate } from "@/lib/usage/report";
import { totalTokens } from "@/lib/usage/types";
import { ccusageSessions, failingClient, fixtureAdapters, fixtureClient, readFixture } from "./helpers";

const NOW = new Date("2026-12-07T12:00:00Z");

async function view(client = fixtureClient()) {
  const sessions = await listAllSessions(fixtureAdapters());
  const usage = await getUsageReport(sessions, { days: 14, now: NOW, client });
  return { sessions, usage, a: buildAnalytics(sessions, usage, { days: 14, now: NOW }) };
}

describe("with ccusage", () => {
  it("totals equal ccusage's totals", async () => {
    const { a } = await view();
    const totals = (readFixture("session.json") as { totals: Record<string, number> }).totals;
    expect(a.source).toBe("ccusage");
    expect(a.totals.total).toBe(totals.totalTokens);
    expect(a.totals.cost).toBeCloseTo(totals.totalCost, 9);
  });

  it("every breakdown adds back up to the totals", async () => {
    const { a } = await view();
    for (const rows of [a.byModel, a.byAgent, a.byProject]) {
      expect(rows.reduce((n, r) => n + r.total, 0)).toBe(a.totals.total);
      expect(rows.reduce((n, r) => n + (r.cost ?? 0), 0)).toBeCloseTo(a.totals.cost ?? 0, 9);
    }
  });

  it("keeps unpriced models out of cost instead of counting them as free", async () => {
    const { a } = await view();
    expect(a.unpricedModels).toEqual(["mystery-local-7b"]);
    const row = a.byModel.find((m) => m.model === "mystery-local-7b");
    expect(row).toMatchObject({ cost: null, priced: false, total: 2900 });
  });

  it("puts usage with no listable session under Unattributed", async () => {
    const { a } = await view();
    const un = a.byProject.find((p) => p.key === UNATTRIBUTED);
    // The archived OpenCode session and the deleted OpenClaw transcript.
    expect(un).toMatchObject({ projectPath: null, sessions: 2, total: 550 + 12080 });
    expect(un?.agents.sort()).toEqual(["openclaw", "opencode"]);
  });

  it("merges a project's sessions across agents", async () => {
    const { a } = await view();
    const demo = a.byProject.find((p) => p.key === "/tmp/demo-app");
    expect(demo?.agents.sort()).toEqual(["claude", "codex", "opencode"]);
  });

  it("rolls cost up by branch", async () => {
    const { a } = await view();
    const release = a.byBranch.find((b) => b.branch === "release");
    expect(release).toMatchObject({ projectPath: "/tmp/other-app", sessions: 2 });
  });

  it("counts browsable sessions per agent and cost-only agents", async () => {
    const { a } = await view();
    const codex = a.byAgent.find((r) => r.agent === "codex");
    expect(codex).toMatchObject({ label: "Codex", sessions: 3, browsable: 3 });
    expect(a.totals.agents).toBe(4);
  });

  it("builds a continuous day series with cost", async () => {
    const { a } = await view();
    expect(a.byDay).toHaveLength(14);
    expect(a.byDay[0].date).toBe(sinceDate(14, NOW));
    const dec4 = a.byDay.find((d) => d.date === "2026-12-04");
    expect(dec4?.cost).toBeGreaterThan(0);
    expect(a.byDay.find((d) => d.date === "2026-11-30")).toMatchObject({ total: 0, cost: 0, sessions: 0 });
  });

  it("warns when the installed ccusage isn't the pinned version", async () => {
    const client = { ...fixtureClient(), version: async () => "99.0.0" };
    const { a } = await view(client);
    expect(a.versionWarning).toContain(CCUSAGE_VERSION);
  });
});

describe("without ccusage", () => {
  it("falls back to local token counts with the reason attached", async () => {
    const { a } = await view(failingClient("timeout"));
    expect(a.source).toBe("local");
    expect(a.degraded).toEqual({ reason: "timeout", detail: "fake timeout" });
    expect(a.totals.cost).toBeNull();
    expect(a.byModel.every((m) => m.cost === null)).toBe(true);
    expect(a.byDay.every((d) => d.cost === null)).toBe(true);
  });

  it("local totals match ccusage for every session it can list", async () => {
    const sessions = await listAllSessions(fixtureAdapters());
    const local = localUsageReport(sessions, null);
    const oracle = new Map(ccusageSessions().map((r) => [`${r.agent}:${r.period}`, r.totalTokens]));
    for (const u of local.sessions) {
      const expected = oracle.get(`${u.agent}:${u.usageKey}`);
      // The one deliberate divergence (see claude-parser.test.ts).
      if (u.usageKey.startsWith("66666666")) continue;
      expect([u.usageKey, totalTokens(u.tokens)]).toEqual([u.usageKey, expected]);
    }
  });
});
