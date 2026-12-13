// The query layer and source selection: every number on the Analytics page
// comes from buildAnalytics over (sessions, usage report).
import { describe, expect, it } from "vitest";
import { listAllSessions, type SessionSummary } from "@/lib/agents";
import { buildAnalytics, UNATTRIBUTED } from "@/lib/query/analytics";
import { CCUSAGE_VERSION, parseSessionReport } from "@/lib/usage/ccusage";
import { getUsageReport, localUsageReport, sinceDate } from "@/lib/usage/report";
import { getSessionCosts } from "@/lib/sessions";
import { sessionCostKey, totalTokens } from "@/lib/usage/types";
import { ccusageSessions, failingClient, fixtureAdapters, fixtureClient, readFixture } from "./helpers";

const NOW = new Date("2026-12-07T12:00:00Z");

// The page's own wiring (see getAnalytics): sessions cut to the window, the
// daily series twice as long for the comparison. `days` null = all time.
async function view(client = fixtureClient(), days: number | null = null) {
  const sessions = await listAllSessions(fixtureAdapters());
  const usage = await getUsageReport(sessions, {
    days: days === null ? null : days * 2,
    since: days === null ? undefined : sinceDate(days, NOW),
    now: NOW,
    client,
  });
  return { sessions, usage, a: buildAnalytics(sessions, usage, { days, now: NOW }) };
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
    const { a } = await view(fixtureClient(), 7);
    expect(a.byDay).toHaveLength(7);
    expect(a.byDay[0].date).toBe("2026-12-01");
    const dec4 = a.byDay.find((d) => d.date === "2026-12-04");
    expect(dec4?.cost).toBeGreaterThan(0);
    expect(a.byDay.find((d) => d.date === "2026-12-07")).toMatchObject({ total: 0, cost: 0, sessions: 0 });
  });
});

describe("one period for every number", () => {
  it("cuts every breakdown to the window, so they add up to the period total", async () => {
    const { a } = await view(fixtureClient(), 7);
    expect(a.window).toEqual({ days: 7, since: "2026-12-01", until: "2026-12-07" });
    const inWindow = a.byDay.reduce((n, d) => n + d.total, 0);
    expect(a.period.total).toBe(inWindow);
    expect(a.totals.total).toBe(inWindow);
    for (const rows of [a.byModel, a.byAgent, a.byProject]) {
      expect(rows.reduce((n, r) => n + r.total, 0)).toBe(inWindow);
      expect(rows.reduce((n, r) => n + (r.cost ?? 0), 0)).toBeCloseTo(a.period.cost ?? 0, 9);
    }
  });

  it("leaves out sessions with no usage in the window", async () => {
    const { a } = await view(fixtureClient(), 7);
    // Two of Codex's three sessions are from November.
    expect(a.byAgent.find((r) => r.agent === "codex")).toMatchObject({ sessions: 1, browsable: 3 });
    const all = (await view()).a;
    expect(a.totals.toolCalls).toBeLessThan(all.totals.toolCalls);
    expect(a.distribution?.count).toBeLessThan(all.distribution?.count ?? 0);
  });

  it("compares against the window before it", async () => {
    const { a } = await view(fixtureClient(), 7);
    // Nov 24–30 holds one Codex session (Nov 25).
    expect(a.period).toMatchObject({ days: 7, hasPrev: true, prevTotal: 2080, activeDays: 6 });
  });

  it("all time starts at the first day with usage and has nothing to compare", async () => {
    const { a } = await view();
    expect(a.window).toEqual({ days: null, since: "2026-11-20", until: "2026-12-07" });
    expect(a.byDay).toHaveLength(18);
    expect(a.period).toMatchObject({ days: 18, hasPrev: false, prevCost: null, prevTotal: 0 });
  });

  it("warns when the installed ccusage isn't the pinned version", async () => {
    const client = { ...fixtureClient(), version: async () => "99.0.0" };
    const { a } = await view(client);
    expect(a.versionWarning).toContain(CCUSAGE_VERSION);
  });
});

describe("per-session costs (Sessions page)", () => {
  it("keys each listable session's ccusage cost by agent and usage key", async () => {
    const costs = (await getSessionCosts({ client: fixtureClient() }))!;
    const sessions = await listAllSessions(fixtureAdapters());
    const totals = (readFixture("session.json") as { totals: Record<string, number> }).totals;
    expect(Object.values(costs).reduce((n: number, c) => n + (c ?? 0), 0)).toBeCloseTo(totals.totalCost, 9);
    const listed = sessions.filter((s) => sessionCostKey(s) in costs);
    expect(listed.length).toBeGreaterThan(0);
    for (const s of listed) {
      const row = ccusageSessions().find((r) => r.agent === s.agent && r.period === s.usageKey)!;
      expect(costs[sessionCostKey(s)]).toBeCloseTo(row.totalCost, 9);
    }
  });

  it("is null when ccusage can't run", async () => {
    expect(await getSessionCosts({ client: failingClient() })).toBeNull();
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

  it("cuts local usage to the window the way ccusage's --since does", async () => {
    const sessions = await listAllSessions(fixtureAdapters());
    const local = localUsageReport(sessions, null, "2026-12-01");
    const oracle = new Map(
      parseSessionReport(readFixture("session-since-2026-12-01.json")).sessions.map((r) => [
        `${r.agent}:${r.usageKey}`,
        totalTokens(r.tokens),
      ]),
    );
    expect(local.sessions.some((u) => u.agent === "codex" && u.usageKey.includes("2026-11-20"))).toBe(false);
    for (const u of local.sessions) {
      if (u.usageKey.startsWith("66666666")) continue; // the documented divergence
      expect([u.usageKey, totalTokens(u.tokens)]).toEqual([u.usageKey, oracle.get(`${u.agent}:${u.usageKey}`)]);
    }
  });

  it("counts only a session's days inside the window", () => {
    const tokens = (n: number) => ({ input: n, output: 0, cacheRead: 0, cacheWrite: 0 });
    const s = {
      agent: "claude",
      usageKey: "spans",
      lastTimestamp: "2026-12-02T10:00:00Z",
      tokens: tokens(300),
      models: { m: { ...tokens(300), messages: 2 } },
      daily: [
        { date: "2026-11-30", model: "m", tokens: tokens(100) },
        { date: "2026-12-02", model: "m", tokens: tokens(200) },
      ],
    } as unknown as SessionSummary;
    const [u] = localUsageReport([s], null, "2026-12-01").sessions;
    expect(u.tokens.input).toBe(200);
    expect(u.models).toEqual([{ model: "m", tokens: tokens(200), cost: null }]);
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
