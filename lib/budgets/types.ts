// Spend budgets: a dollar limit on a scope (everything, one agent, one
// project or one client) over a calendar period. Stored in
// ${AGENTSESSIONS_HOME:-~/.agentsessions}/budgets.json so the web app, the
// CLI and the agent status line all read the same file.
// Client-safe: no node imports.
import { agentLabel } from "@/lib/agents/types";
import { isoDay, parseDay } from "@/lib/query/buckets";

export type BudgetScope =
  | { kind: "all" }
  | { kind: "agent"; agent: string }
  | { kind: "project"; path: string; name: string }
  | { kind: "client"; name: string };

export type BudgetPeriod = "day" | "week" | "month";

export type Budget = {
  id: string;
  scope: BudgetScope;
  period: BudgetPeriod;
  amount: number; // USD
  warnAt: number; // percent of `amount` that counts as a warning, 1-100
};

export const PERIOD_LABEL: Record<BudgetPeriod, { adj: string; noun: string; current: string }> = {
  day: { adj: "Daily", noun: "day", current: "today" },
  week: { adj: "Weekly", noun: "week", current: "this week" },
  month: { adj: "Monthly", noun: "month", current: "this month" },
};

export const DEFAULT_WARN_AT = 80;

export function scopeLabel(scope: BudgetScope): string {
  switch (scope.kind) {
    case "all":
      return "All agents";
    case "agent":
      return agentLabel(scope.agent);
    case "project":
      return scope.name;
    case "client":
      return scope.name;
  }
}

export function scopeKey(scope: BudgetScope): string {
  switch (scope.kind) {
    case "all":
      return "all";
    case "agent":
      return `agent:${scope.agent}`;
    case "project":
      return `project:${scope.path}`;
    case "client":
      return `client:${scope.name}`;
  }
}

// ── Parsing ────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

function parseScope(v: unknown): BudgetScope | null {
  if (!isObj(v)) return null;
  switch (v.kind) {
    case "all":
      return { kind: "all" };
    case "agent":
      return nonEmpty(v.agent) ? { kind: "agent", agent: v.agent } : null;
    case "project":
      if (!nonEmpty(v.path)) return null;
      return { kind: "project", path: v.path, name: nonEmpty(v.name) ? v.name : v.path.split(/[\\/]/).filter(Boolean).pop() ?? v.path };
    case "client":
      return nonEmpty(v.name) ? { kind: "client", name: v.name } : null;
    default:
      return null;
  }
}

// One budget, or null when it's unusable. Missing ids are filled in by
// `newId` so hand-edited files still work.
export function parseBudget(v: unknown, newId: () => string): Budget | null {
  if (!isObj(v)) return null;
  const scope = parseScope(v.scope);
  const period = v.period;
  const amount = v.amount;
  if (!scope || (period !== "day" && period !== "week" && period !== "month")) return null;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return null;
  const warnAt =
    typeof v.warnAt === "number" && Number.isFinite(v.warnAt) ? Math.min(100, Math.max(1, Math.round(v.warnAt))) : DEFAULT_WARN_AT;
  return { id: nonEmpty(v.id) ? v.id : newId(), scope, period, amount: Math.round(amount * 100) / 100, warnAt };
}

// Tolerant: a broken entry is dropped, a broken file means no budgets.
export function parseBudgets(json: unknown, newId: () => string): Budget[] {
  const list = isObj(json) && Array.isArray(json.budgets) ? json.budgets : [];
  const seen = new Set<string>();
  return list.flatMap((b) => {
    const parsed = parseBudget(b, newId);
    if (!parsed || seen.has(parsed.id)) return [];
    seen.add(parsed.id);
    return [parsed];
  });
}

// ── Calendar periods (local days, weeks start on Monday) ──────────────

export function addDays(iso: string, n: number): string {
  const d = parseDay(iso);
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

export function periodRange(period: BudgetPeriod, today: string): { start: string; end: string } {
  const d = parseDay(today);
  if (period === "day") return { start: today, end: today };
  if (period === "week") {
    const start = addDays(today, -((d.getDay() + 6) % 7));
    return { start, end: addDays(start, 6) };
  }
  return {
    start: isoDay(new Date(d.getFullYear(), d.getMonth(), 1)),
    end: isoDay(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
  };
}

// Days from `start` to `end`, inclusive.
export function dayRange(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}
