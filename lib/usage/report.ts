// Picks the accounting source for a request: ccusage when it runs cleanly,
// otherwise a token-only report built from our own parsers, with the reason
// attached so the UI can say why costs are missing.
import { addTokens, localDay, zeroTokens } from "@/lib/agents/parse-utils";
import type { SessionSummary } from "@/lib/agents/types";
import { CCUSAGE_VERSION, defaultCcusageClient, pricingMode, type CcusageClient } from "./ccusage";
import type { DayUsage, SessionUsage, UsageReport } from "./types";

export type UsageReportOptions = {
  days: number | null; // how far back the daily series goes; null = all of it
  since?: string; // per-session usage from this day on (YYYY-MM-DD); omitted = all time
  now?: Date;
  client?: CcusageClient;
};

export function sinceDate(days: number, now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - (days - 1));
  return localDay(d.getTime());
}

export async function getUsageReport(
  sessions: SessionSummary[],
  opts: UsageReportOptions,
): Promise<UsageReport> {
  const client = opts.client ?? defaultCcusageClient();
  const [s, d, version] = await Promise.all([
    client.sessions(opts.since),
    client.daily(opts.days === null ? undefined : sinceDate(opts.days, opts.now)),
    client.version(),
  ]);

  if (!s.ok) return localUsageReport(sessions, { reason: s.reason, detail: s.detail }, opts.since);
  if (!d.ok) return localUsageReport(sessions, { reason: d.reason, detail: d.detail }, opts.since);

  return {
    source: "ccusage",
    degraded: null,
    pricing: pricingMode(),
    ccusageVersion: version,
    versionWarning:
      version && version !== CCUSAGE_VERSION
        ? `ccusage ${version} is installed; AgentSessions is tested with ${CCUSAGE_VERSION}`
        : null,
    sessions: s.data.sessions,
    days: d.data,
    unpricedModels: s.data.unpricedModels,
  };
}

// Token totals from our own parsers. Same de-duplication rules as ccusage,
// but no prices, so every cost is null. With `since`, each session counts
// only its usage from that day on, as ccusage's own --since does.
export function localUsageReport(
  sessions: SessionSummary[],
  degraded: UsageReport["degraded"],
  since?: string,
): UsageReport {
  const usage: SessionUsage[] = sessions
    .map((s): SessionUsage => {
      if (!since) {
        return {
          agent: s.agent,
          usageKey: s.usageKey,
          lastActivity: s.lastTimestamp,
          tokens: s.tokens,
          cost: null,
          models: Object.entries(s.models).map(([model, m]) => ({
            model,
            tokens: { input: m.input, output: m.output, cacheRead: m.cacheRead, cacheWrite: m.cacheWrite },
            cost: null,
          })),
        };
      }
      const tokens = zeroTokens();
      const models = new Map<string, ReturnType<typeof zeroTokens>>();
      for (const d of s.daily) {
        if (d.date < since) continue;
        addTokens(tokens, d.tokens);
        const m = models.get(d.model) ?? zeroTokens();
        addTokens(m, d.tokens);
        models.set(d.model, m);
      }
      return {
        agent: s.agent,
        usageKey: s.usageKey,
        lastActivity: s.lastTimestamp,
        tokens,
        cost: null,
        models: [...models].map(([model, t]) => ({ model, tokens: t, cost: null })),
      };
    })
    .filter((u) => u.tokens.input + u.tokens.output + u.tokens.cacheRead + u.tokens.cacheWrite > 0);

  const days = new Map<string, DayUsage>();
  for (const s of sessions) {
    for (const d of s.daily) {
      let day = days.get(d.date);
      if (!day) {
        day = { date: d.date, tokens: zeroTokens(), cost: null, agents: [] };
        days.set(d.date, day);
      }
      addTokens(day.tokens, d.tokens);
      let agent = day.agents.find((a) => a.agent === s.agent);
      if (!agent) {
        agent = { agent: s.agent, tokens: zeroTokens(), cost: null };
        day.agents.push(agent);
      }
      addTokens(agent.tokens, d.tokens);
    }
  }

  return {
    source: "local",
    degraded,
    pricing: null,
    ccusageVersion: null,
    versionWarning: null,
    sessions: usage,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    unpricedModels: [],
  };
}
