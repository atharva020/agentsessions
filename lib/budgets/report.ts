// Wires budgets to the data planes: sessions from our parsers, costs from
// ccusage, client names from clients.json. Every evaluation also refreshes
// the status-line snapshot.
import { localDay } from "@/lib/agents/parse-utils";
import { configDir, loadClientsConfig, resolveProject } from "@/lib/export/config";
import { parseDay } from "@/lib/query/buckets";
import { listSessions, type SourceOptions } from "@/lib/sessions";
import { getUsageReport } from "@/lib/usage/report";
import {
  budgetOptions,
  evaluateBudgets,
  historyStart,
  indexBudgetData,
  type BudgetOptions,
  type BudgetReport,
} from "./evaluate";
import { loadBudgets, writeStatusSnapshot } from "./store";
import type { Budget } from "./types";

export type BudgetView = { budgets: Budget[]; report: BudgetReport; options: BudgetOptions };

export async function getBudgetView(opts: SourceOptions & { now?: Date; dir?: string } = {}): Promise<BudgetView> {
  const now = opts.now ?? new Date();
  const dir = opts.dir ?? configDir();
  const today = localDay(now.getTime());
  const start = historyStart(today);
  const days = Math.round((parseDay(today).getTime() - parseDay(start).getTime()) / 86_400_000) + 1;

  const [sessions, budgets, clients] = await Promise.all([
    listSessions(opts.adapters),
    loadBudgets(dir),
    loadClientsConfig(dir),
  ]);
  const usage = await getUsageReport(sessions, { days, since: start, now, client: opts.client });

  const priced = usage.source === "ccusage" && usage.pricing !== null;
  const idx = indexBudgetData({
    today,
    priced,
    days: usage.days,
    usage: usage.sessions,
    sessions,
    clientOf: (p) => resolveProject(p, clients, "").client,
  });

  const report: BudgetReport = {
    generatedAt: now.toISOString(),
    today,
    source: usage.source,
    degraded: usage.degraded,
    todaySpent: priced ? (idx.allDays.get(today) ?? 0) : null,
    statuses: evaluateBudgets(budgets, idx),
  };
  await writeStatusSnapshot(report, dir);

  return { budgets, report, options: budgetOptions(idx, clients.clients.map((c) => c.name)) };
}
