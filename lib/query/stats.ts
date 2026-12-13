// Summary statistics behind the Analytics charts: the session cost
// distribution, the activity calendar, and the token-type spend split.
// Pure and client-safe.
import type { ModelPrice } from "@/lib/usage/types";
import { isoDay, parseDay } from "./buckets";

// Linear-interpolated quantile of an ascending array (q in 0..1).
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/* ── Distribution of per-session values ──────────────────────────────── */

export type Bin = { lo: number; hi: number; count: number; sum: number };

export type Distribution = {
  count: number;
  sum: number;
  median: number;
  p90: number;
  max: number;
  bins: Bin[]; // log-spaced, oldest-style ascending; empty bins inside the range are kept
  top: { n: number; share: number } | null; // the top 10% of sessions and their share of the sum
};

const round = (v: number) => Number(v.toPrecision(12));

// Bin edges on a 1–3–10 log ladder (… 0.1, 0.3, 1, 3, 10 …), or whole
// decades when the values span more than five of them. Session costs are
// heavily skewed, so equal-width bins would put nearly everything in one.
export function logEdges(min: number, max: number): number[] {
  const lowExp = Math.floor(Math.log10(min));
  const highExp = Math.floor(Math.log10(max)) + 1;
  const steps = highExp - lowExp <= 5 ? [1, 3] : [1];
  const ladder: number[] = [];
  for (let e = lowExp; e <= highExp; e++) for (const m of steps) ladder.push(round(m * 10 ** e));
  const start = ladder.findLastIndex((v) => v <= min);
  const end = ladder.findIndex((v) => v > max);
  return ladder.slice(Math.max(start, 0), end + 1);
}

// Positive values only: a session with no priced usage has no cost to place.
export function distribution(values: number[]): Distribution | null {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const sum = sorted.reduce((n, v) => n + v, 0);
  const max = sorted[sorted.length - 1];
  const edges = logEdges(sorted[0], max);
  const bins: Bin[] = edges.slice(0, -1).map((lo, i) => ({ lo, hi: edges[i + 1], count: 0, sum: 0 }));
  let b = 0;
  for (const v of sorted) {
    while (v >= bins[b].hi) b++;
    bins[b].count += 1;
    bins[b].sum += v;
  }
  let top: Distribution["top"] = null;
  if (sorted.length >= 10) {
    const n = Math.ceil(sorted.length / 10);
    top = { n, share: sorted.slice(-n).reduce((s, v) => s + v, 0) / sum };
  }
  return { count: sorted.length, sum, median: quantile(sorted, 0.5), p90: quantile(sorted, 0.9), max, bins, top };
}

/* ── Activity calendar ────────────────────────────────────────────────── */

export type Level = 0 | 1 | 2 | 3 | 4;
export type CalendarCell = { date: string; value: number; level: Level } | null;

export type Calendar = {
  weeks: CalendarCell[][]; // columns of 7 (Mon..Sun); null outside the series
  // Label above the column where a month starts; January carries its year.
  months: { week: number; label: string; year?: number }[];
  levelMax: number[]; // largest value at each level 1..4 (index 0 unused)
};

// Levels are percentile ranks among active days (quartiles), so a few huge
// days don't wash every other day out to the lightest step.
export function calendar(days: { date: string; value: number }[]): Calendar {
  const active = days.map((d) => d.value).filter((v) => v > 0).sort((a, b) => a - b);
  const rankLE = (v: number) => {
    let lo = 0;
    let hi = active.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (active[mid] <= v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const level = (v: number): Level => (v > 0 ? (Math.ceil((4 * rankLE(v)) / active.length) as Level) : 0);

  const levelMax = [0, 0, 0, 0, 0];
  const cells: CalendarCell[] = [];
  if (days.length) {
    const lead = (parseDay(days[0].date).getDay() + 6) % 7; // Monday-first
    for (let i = 0; i < lead; i++) cells.push(null);
  }
  for (const d of days) {
    const l = level(d.value);
    levelMax[l] = Math.max(levelMax[l], d.value);
    cells.push({ date: d.date, value: d.value, level: l });
  }
  while (cells.length % 7) cells.push(null);

  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  // Label each month at its first column; drop a label crowded by the next.
  const months: Calendar["months"] = [];
  weeks.forEach((week, w) => {
    const first = week.find((c) => c !== null);
    if (!first) return;
    const starts = w === 0 || week.some((c) => c?.date.endsWith("-01"));
    if (!starts) return;
    const date = w === 0 ? first.date : week.find((c) => c?.date.endsWith("-01"))!.date;
    const d = parseDay(date);
    const label = d.toLocaleDateString("en-US", { month: "short" });
    const prev = months[months.length - 1];
    if (prev && w - prev.week < 3) months.pop();
    months.push({ week: w, label, ...(d.getMonth() === 0 && w > 0 ? { year: d.getFullYear() } : {}) });
  });

  return { weeks, months, levelMax };
}

export type Rhythm = {
  totalDays: number;
  activeDays: number;
  longestStreak: number; // consecutive active days
  busiestWeekday: { day: number; avg: number } | null; // 0 = Monday
  peak: { date: string; value: number } | null;
  byWeekday: number[]; // average value per weekday, Monday first (0 when the weekday isn't in the range)
};

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const weekdayName = (day: number) => WEEKDAYS[day];

export function rhythm(days: { date: string; value: number }[]): Rhythm {
  let streak = 0;
  let longest = 0;
  let peak: Rhythm["peak"] = null;
  const sum = [0, 0, 0, 0, 0, 0, 0];
  const seen = [0, 0, 0, 0, 0, 0, 0];
  for (const d of days) {
    streak = d.value > 0 ? streak + 1 : 0;
    longest = Math.max(longest, streak);
    if (d.value > 0 && (!peak || d.value > peak.value)) peak = { date: d.date, value: d.value };
    const wd = (parseDay(d.date).getDay() + 6) % 7;
    sum[wd] += d.value;
    seen[wd] += 1;
  }
  let busiest: Rhythm["busiestWeekday"] = null;
  sum.forEach((s, day) => {
    if (!seen[day] || s <= 0) return;
    const avg = s / seen[day];
    if (!busiest || avg > busiest.avg) busiest = { day, avg };
  });
  return {
    totalDays: days.length,
    activeDays: days.filter((d) => d.value > 0).length,
    longestStreak: longest,
    busiestWeekday: busiest,
    peak,
    byWeekday: sum.map((s, d) => (seen[d] ? s / seen[d] : 0)),
  };
}

// The calendar's continuous day list, shifted to start on a given day
// (used to cap long ranges at the last 53 weeks).
export function lastWeeks<T extends { date: string }>(days: T[], weeks: number): T[] {
  if (!days.length) return days;
  const end = parseDay(days[days.length - 1].date);
  const start = new Date(end);
  start.setDate(end.getDate() - ((end.getDay() + 6) % 7) - (weeks - 1) * 7); // a Monday
  const from = isoDay(start);
  return days.filter((d) => d.date >= from);
}

/* ── Spend by token type ──────────────────────────────────────────────── */

export const TOKEN_TYPES = ["output", "input", "cacheWrite", "cacheRead"] as const;
export type TokenType = (typeof TOKEN_TYPES)[number];
type Tokens = Record<TokenType, number>;

export type TokenSplit = {
  tokens: Tokens;
  spend: Tokens | null; // null when no model had both a cost and a price
  coverage: number; // share of total cost the spend split accounts for
  cacheSavings: number | null; // net saving vs sending cached context as fresh input
};

// ccusage reports cost per model, not per token type, so the spend split is
// estimated from each model's per-token prices and then scaled to the cost
// ccusage reported for that model (which absorbs long-context tiers).
export function tokenSplit(
  models: { model: string; tokens: Tokens; cost: number | null }[],
  prices: Record<string, ModelPrice | null>,
): TokenSplit {
  const tokens: Tokens = { output: 0, input: 0, cacheWrite: 0, cacheRead: 0 };
  const spend: Tokens = { output: 0, input: 0, cacheWrite: 0, cacheRead: 0 };
  let covered = 0;
  let totalCost = 0;
  let savings = 0;
  for (const m of models) {
    for (const t of TOKEN_TYPES) tokens[t] += m.tokens[t];
    totalCost += m.cost ?? 0;
    const price = prices[m.model];
    if (!price || !m.cost) continue;
    const est = Object.fromEntries(TOKEN_TYPES.map((t) => [t, (m.tokens[t] * price[t]) / 1e6])) as Tokens;
    const estTotal = TOKEN_TYPES.reduce((n, t) => n + est[t], 0);
    if (estTotal <= 0) continue;
    const scale = m.cost / estTotal;
    for (const t of TOKEN_TYPES) spend[t] += est[t] * scale;
    covered += m.cost;
    // Cache reads would have been billed as input; cache writes cost extra.
    const saved =
      m.tokens.cacheRead * (price.input - price.cacheRead) - m.tokens.cacheWrite * (price.cacheWrite - price.input);
    savings += (saved / 1e6) * scale;
  }
  return {
    tokens,
    spend: covered > 0 ? spend : null,
    coverage: totalCost > 0 ? covered / totalCost : 0,
    cacheSavings: covered > 0 ? savings : null,
  };
}
