// Golden tests: pin what the parsers and the analytics view produce for the
// fixtures. Any change to these snapshots is a change in numbers users see —
// review the diff and confirm every changed value is intended before
// updating (`npx vitest -u`).
import { describe, expect, it } from "vitest";
import { createClaudeAdapter } from "@/lib/agents/claude";
import { getAnalytics, listProjectGroups, listSessions } from "@/lib/sessions";
import { fixtureAdapters, fixtureClient, stable } from "./helpers";

describe("all agents", () => {
  it("lists sessions", async () => {
    const sessions = await listSessions(fixtureAdapters());
    const byId = Object.fromEntries(sessions.map((s) => [`${s.agent}:${s.id}`, stable(s)]));
    expect(byId).toMatchSnapshot();
  });

  it("groups sessions by project across agents", async () => {
    // Groups are ordered by file mtime, which a fresh checkout makes
    // arbitrary; snapshot them by path instead.
    const groups = (await listProjectGroups(fixtureAdapters())).sort((a, b) =>
      a.projectPath.localeCompare(b.projectPath),
    );
    expect(
      groups.map((g) => ({
        projectPath: g.projectPath,
        sessions: g.sessions.map((s) => `${s.agent}:${s.id}`).sort(),
      })),
    ).toMatchSnapshot();
  });

  it("returns nothing when no projects dir exists", async () => {
    const adapter = createClaudeAdapter(["/nonexistent/agentsessions-test"]);
    expect(await listSessions([adapter])).toEqual([]);
  });
});

describe("analytics", () => {
  it("joins sessions to ccusage usage", async () => {
    const a = await getAnalytics(7, {
      adapters: fixtureAdapters(),
      client: fixtureClient(),
      now: new Date("2026-12-05T12:00:00Z"),
    });
    // A year of days for the weekly/monthly views; its tail is the window.
    const { history, ...view } = a;
    expect(history).toHaveLength(366);
    expect(history.slice(-7)).toEqual(view.byDay);
    expect(view).toMatchSnapshot();
  });
});
