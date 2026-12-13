// Session queries used by the pages. Parsing lives in lib/agents, accounting
// in lib/usage, aggregation in lib/query; this module wires them together.
import { listAllSessions, type AgentAdapter, type SessionSummary } from "./agents";
import { buildAnalytics, type AnalyticsView } from "./query/analytics";
import type { CcusageClient } from "./usage/ccusage";
import { getUsageReport } from "./usage/report";
import type { UsageReport } from "./usage/types";

export type { ModelStats, SessionSummary, TokenStats } from "./agents";

export type ProjectGroup = {
  projectPath: string;
  projectName: string;
  projectDirKey: string;
  sessions: SessionSummary[];
  lastActivity: number; // max modifiedAt across its sessions
};

// `adapters` and `client` are overridable so tests can point the parsers and
// ccusage at fixtures.
export type SourceOptions = { adapters?: AgentAdapter[]; client?: CcusageClient };

export async function listSessions(adapters?: AgentAdapter[]): Promise<SessionSummary[]> {
  return listAllSessions(adapters);
}

// Sessions grouped by project directory. Projects worked on with several
// agents get one group holding all of their sessions.
export function groupByProject(sessions: SessionSummary[]): ProjectGroup[] {
  const byProject = new Map<string, ProjectGroup>();

  for (const s of sessions) {
    let group = byProject.get(s.projectPath);
    if (!group) {
      group = {
        projectPath: s.projectPath,
        projectName: s.projectName,
        projectDirKey: s.projectDirKey,
        sessions: [],
        lastActivity: 0,
      };
      byProject.set(s.projectPath, group);
    }
    group.sessions.push(s);
    group.lastActivity = Math.max(group.lastActivity, s.modifiedAt);
  }

  const groups = [...byProject.values()];
  groups.sort((a, b) => b.lastActivity - a.lastActivity || a.projectPath.localeCompare(b.projectPath));
  return groups;
}

export async function listProjectGroups(adapters?: AgentAdapter[]): Promise<ProjectGroup[]> {
  return groupByProject(await listSessions(adapters));
}

export async function getUsage(
  days: number,
  opts: SourceOptions & { now?: Date } = {},
): Promise<{ sessions: SessionSummary[]; usage: UsageReport }> {
  const sessions = await listSessions(opts.adapters);
  const usage = await getUsageReport(sessions, { days, now: opts.now, client: opts.client });
  return { sessions, usage };
}

const HISTORY_DAYS = 366;

export async function getAnalytics(
  days = 30,
  opts: SourceOptions & { now?: Date } = {},
): Promise<AnalyticsView> {
  // A year of daily usage: twice the window for the period comparison, and
  // enough history for the weekly and monthly views.
  const historyDays = Math.max(days * 2, HISTORY_DAYS);
  const { sessions, usage } = await getUsage(historyDays, opts);
  return buildAnalytics(sessions, usage, { days, historyDays, now: opts.now });
}
