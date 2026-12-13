// Golden tests: pin what the parser produces *today*, bugs included.
// Phase 1 fixes will change these snapshots on purpose — review the diff and
// confirm every changed number is an intended correction before updating
// (`npx vitest -u`).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAnalytics, listProjectGroups, listSessions } from "@/lib/sessions";
import { CLAUDE_PROJECTS, stable } from "./helpers";

describe("claude parser (current behavior)", () => {
  it("lists sessions", async () => {
    const sessions = await listSessions(CLAUDE_PROJECTS);
    const byId = Object.fromEntries(sessions.map((s) => [s.id, stable(s)]));
    expect(byId).toMatchSnapshot();
  });

  it("groups sessions by project", async () => {
    const groups = await listProjectGroups(CLAUDE_PROJECTS);
    expect(
      groups.map((g) => ({
        projectPath: g.projectPath,
        sessions: g.sessions.map((s) => s.id).sort(),
      })),
    ).toMatchSnapshot();
  });

  it("returns nothing for a missing projects dir", async () => {
    expect(await listSessions("/nonexistent/agentsessions-test")).toEqual([]);
  });
});

describe("analytics (current behavior)", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
  });
  afterAll(() => vi.useRealTimers());

  it("aggregates totals, models, tools, projects and days", async () => {
    const a = await getAnalytics(7, CLAUDE_PROJECTS);
    expect(a).toMatchSnapshot();
  });
});
