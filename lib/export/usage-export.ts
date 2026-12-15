// The team-export boundary: turns joined usage into rows that are safe to
// leave the machine. Rows are built field by field from an allowlist, so
// prompts, code, titles and file paths cannot end up in an export.
import { localDay } from "@/lib/agents/parse-utils";
import type { DailyModelUsage, SessionSummary, TokenStats } from "@/lib/agents/types";
import type { UsageReport } from "@/lib/usage/types";
import { hashId, resolveProject, type ClientsConfig } from "./config";

export const EXPORT_SCHEMA_VERSION = 1;

export type UsageExportRow = {
  day: string; // YYYY-MM-DD, local time
  agent: string;
  model: string;
  client: string | null; // from clients.json, else null
  project: string; // name from clients.json, else a salted hash
  branch: string | null; // git branch (hashed if hashBranches is set)
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cost: number | null; // USD; null when the model (or source) has no price
};

// The only keys a row may carry. Tests assert rows match this exactly.
export const EXPORT_ROW_KEYS: (keyof UsageExportRow)[] = [
  "day",
  "agent",
  "model",
  "client",
  "project",
  "branch",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "cost",
];

export type UsageExport = {
  schemaVersion: typeof EXPORT_SCHEMA_VERSION;
  generatedAt: string;
  source: UsageReport["source"];
  pricing: UsageReport["pricing"];
  ccusageVersion: string | null;
  since: string | null;
  until: string | null;
  rows: UsageExportRow[];
};

const FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const;

// Relative per-token cost of each token type (Anthropic's ratios), used only
// to apportion one session's cost across the days it ran.
export const COST_WEIGHT: TokenStats = { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 };

// Split an integer total across weights so the parts sum back exactly.
export function splitInt(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length) return [];
  if (sum <= 0) {
    // Nothing to go on: everything lands on the first bucket.
    return weights.map((_, i) => (i === 0 ? total : 0));
  }
  const raw = weights.map((w) => (total * w) / sum);
  const parts = raw.map(Math.floor);
  let rest = total - parts.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    parts[i]++;
    rest--;
  }
  return parts;
}

// Which days a session's usage of one model fell on, from our own parse.
// Falls back to the session's days for any model (model names can differ
// between ccusage and the agent's logs), then to its last activity.
export function daysFor(s: SessionSummary | undefined, model: string, lastActivity: string | null): DailyModelUsage[] {
  if (s) {
    const exact = s.daily.filter((d) => d.model === model);
    if (exact.length) return exact;
    if (s.daily.length) {
      const byDate = new Map<string, DailyModelUsage>();
      for (const d of s.daily) {
        const acc = byDate.get(d.date) ?? { date: d.date, model, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
        for (const f of FIELDS) acc.tokens[f] += d.tokens[f];
        byDate.set(d.date, acc);
      }
      return [...byDate.values()];
    }
  }
  const when = lastActivity ?? s?.lastTimestamp;
  const date = when ? localDay(when) : "";
  return [{ date: date || "unknown", model, tokens: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }];
}

export function buildUsageExport(
  sessions: SessionSummary[],
  usage: UsageReport,
  config: ClientsConfig,
  salt: string,
  opts: { since?: string | null; until?: string | null; now?: Date } = {},
): UsageExport {
  const meta = new Map(sessions.map((s) => [`${s.agent}\u0000${s.usageKey}`, s]));
  const rows = new Map<string, UsageExportRow>();

  for (const u of usage.sessions) {
    const s = meta.get(`${u.agent}\u0000${u.usageKey}`);
    const ref = s ? resolveProject(s.projectPath, config, salt) : { client: null, project: "unattributed" };
    const branch = s?.gitBranch ? (config.hashBranches ? hashId("b", s.gitBranch, salt) : s.gitBranch) : null;

    for (const m of u.models) {
      const days = daysFor(s, m.model, u.lastActivity);
      // Each token type keeps its own day distribution; cost follows a
      // cost-weighted mix of them.
      const split = Object.fromEntries(
        FIELDS.map((f) => {
          const w = days.map((d) => d.tokens[f]);
          const fallback = days.map((d) => FIELDS.reduce((n, g) => n + d.tokens[g], 0));
          return [f, splitInt(m.tokens[f], w.some((x) => x > 0) ? w : fallback)];
        }),
      ) as Record<(typeof FIELDS)[number], number[]>;
      const costWeights = days.map((d) => FIELDS.reduce((n, f) => n + d.tokens[f] * COST_WEIGHT[f], 0));
      const costSum = costWeights.reduce((a, b) => a + b, 0);

      days.forEach((d, i) => {
        const key = [d.date, u.agent, m.model, ref.client ?? "", ref.project, branch ?? ""].join("\u0000");
        let row = rows.get(key);
        if (!row) {
          row = {
            day: d.date,
            agent: u.agent,
            model: m.model,
            client: ref.client,
            project: ref.project,
            branch,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            cost: null,
          };
          rows.set(key, row);
        }
        row.inputTokens += split.input[i];
        row.outputTokens += split.output[i];
        row.cacheReadTokens += split.cacheRead[i];
        row.cacheWriteTokens += split.cacheWrite[i];
        if (m.cost !== null) {
          const share = costSum > 0 ? costWeights[i] / costSum : i === 0 ? 1 : 0;
          row.cost = (row.cost ?? 0) + m.cost * share;
        }
      });
    }
  }

  const since = opts.since ?? null;
  const until = opts.until ?? null;
  const out = [...rows.values()]
    .filter((r) => (!since || r.day >= since) && (!until || r.day <= until))
    .map((r) => ({ ...r, cost: r.cost === null ? null : Math.round(r.cost * 1e6) / 1e6 }))
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        a.agent.localeCompare(b.agent) ||
        a.project.localeCompare(b.project) ||
        a.model.localeCompare(b.model),
    );

  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    generatedAt: (opts.now ?? new Date()).toISOString(),
    source: usage.source,
    pricing: usage.pricing,
    ccusageVersion: usage.ccusageVersion,
    since,
    until,
    rows: out,
  };
}

function csvCell(v: string | number | null): string {
  if (v === null) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function usageExportToCsv(e: UsageExport): string {
  const lines = [EXPORT_ROW_KEYS.join(",")];
  for (const r of e.rows) lines.push(EXPORT_ROW_KEYS.map((k) => csvCell(r[k])).join(","));
  return lines.join("\n") + "\n";
}
