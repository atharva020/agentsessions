"use client";

// Analytics charts, hand-built (no chart library) to the dataviz mark specs:
// bars <= 24px thick with a 4px rounded data end, a 2px surface gap between
// touching fills, hairline solid gridlines, text in text tokens (never the
// series color), and a hover/focus tooltip on every mark. Colors come from
// the validated --viz-* tokens in globals.css.

import { useState } from "react";
import { formatCompact, formatNumber, formatUSD, pct } from "@/lib/format";

export type Series = { key: string; label: string; color: string };
export type Metric = "cost" | "tokens";

const fmt = (metric: Metric, v: number | null) => (metric === "cost" ? formatUSD(v) : formatCompact(v ?? 0));

// Axis ticks are already round: no cents on whole dollars.
const tickLabel = (metric: Metric, t: number) =>
  metric === "tokens" ? formatCompact(t) : t === 0 ? "$0" : Number.isInteger(t) ? `$${formatCompact(t)}` : `$${t}`;

// Round axis maximum and 4-5 clean ticks (0, 25, 50…; 0, 2K, 4K…).
function niceScale(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const rough = max / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Number(v.toPrecision(12)));
  return { top, ticks };
}

function shortDate(iso: string, weekday = false): string {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(weekday ? { weekday: "short" } : {}),
  });
}

/* ── shared pieces ──────────────────────────────────────────────────── */

function Tooltip({
  children,
  className = "",
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      role="tooltip"
      style={style}
      className={`pointer-events-none absolute z-20 min-w-[160px] rounded-lg bg-surface-dark px-3 py-2 text-[12px] leading-[1.5] text-on-dark-soft shadow-lg ${className}`}
    >
      {children}
    </div>
  );
}

// Tooltip rows key their series with a short stroke, value first.
function TipRow({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      {color && <span className="h-[2px] w-2.5 shrink-0 rounded-full" style={{ background: color }} />}
      <span className="font-medium tabular-nums text-on-dark">{value}</span>
      <span className="truncate">{label}</span>
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; value?: string }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5 text-[12px] text-muted">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: i.color }} />
          {i.label}
          {i.value && <span className="font-medium text-body-strong">{i.value}</span>}
        </li>
      ))}
    </ul>
  );
}

/* ── Sparkline (stat tiles) ─────────────────────────────────────────── */

// De-emphasis line with the latest point in the accent; no axes.
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  const w = 120;
  const h = 32;
  const max = Math.max(...values, Number.EPSILON);
  const pts = values.map((v, i) => [(i / Math.max(values.length - 1, 1)) * (w - 6) + 3, h - 4 - (v / max) * (h - 8)]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1] ?? [0, 0];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="overflow-visible">
      <polygon points={`3,${h - 4} ${line} ${lx},${h - 4}`} fill="var(--viz-bar)" opacity={0.1} />
      <polyline points={line} fill="none" stroke="var(--viz-other)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={4} fill="var(--viz-bar)" stroke="var(--color-canvas)" strokeWidth={2} />
    </svg>
  );
}

/* ── Spend over time: stacked columns by agent ─────────────────────── */

export type DayPoint = {
  date: string;
  total: number;
  cost: number | null;
  sessions: number;
  agents: { agent: string; total: number; cost: number | null }[];
};

export type Granularity = "daily" | "weekly" | "monthly";

const GRANULARITY: Record<Granularity, { label: string; count: number; range: string; tick: number; column: string }> = {
  daily: { label: "Daily", count: 30, range: "last 30 days", tick: 7, column: "Day" },
  weekly: { label: "Weekly", count: 12, range: "last 12 weeks", tick: 2, column: "Week of" },
  monthly: { label: "Monthly", count: 12, range: "last 12 months", tick: 1, column: "Month" },
};

// One column of the chart: a day, a week (Monday start) or a month.
type Bucket = {
  key: string;
  axisLabel: string;
  tipLabel: string;
  sessions: number | null; // only for days; sessions span days, so sums would double count
  activeDays: number;
  total: number;
  agents: Map<string, { total: number; cost: number }>;
};

// Dates are YYYY-MM-DD local days; build Date objects from the parts so the
// server and the browser bucket identically whatever their time zones.
function parts(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function bucketKey(date: string, g: Granularity): string {
  if (g === "daily") return date;
  if (g === "monthly") return date.slice(0, 7);
  const d = parts(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
  return iso(d);
}

function bucketLabels(key: string, g: Granularity, isLast: boolean): { axisLabel: string; tipLabel: string } {
  if (g === "monthly") {
    const d = parts(`${key}-01`);
    const month = d.toLocaleDateString("en-US", { month: "short" });
    return {
      axisLabel: d.getMonth() === 0 ? `${month} ${d.getFullYear()}` : month,
      tipLabel: `${d.toLocaleDateString("en-US", { month: "long", year: "numeric" })}${isLast ? " (so far)" : ""}`,
    };
  }
  if (g === "weekly") {
    return { axisLabel: shortDate(key), tipLabel: `Week of ${shortDate(key)}${isLast ? " (so far)" : ""}` };
  }
  return { axisLabel: shortDate(key), tipLabel: shortDate(key, true) };
}

export function buildBuckets(history: DayPoint[], g: Granularity): Bucket[] {
  const byKey = new Map<string, Bucket>();
  for (const d of history) {
    const key = bucketKey(d.date, g);
    let b = byKey.get(key);
    if (!b) {
      b = { key, axisLabel: "", tipLabel: "", sessions: g === "daily" ? 0 : null, activeDays: 0, total: 0, agents: new Map() };
      byKey.set(key, b);
    }
    b.total += d.total;
    if (b.sessions !== null) b.sessions += d.sessions;
    if (d.total > 0) b.activeDays += 1;
    for (const a of d.agents) {
      const acc = b.agents.get(a.agent) ?? { total: 0, cost: 0 };
      acc.total += a.total;
      acc.cost += a.cost ?? 0;
      b.agents.set(a.agent, acc);
    }
  }
  // History is oldest-first and continuous, so insertion order is time order.
  const buckets = [...byKey.values()].slice(-GRANULARITY[g].count);
  buckets.forEach((b, i) => Object.assign(b, bucketLabels(b.key, g, i === buckets.length - 1)));
  return buckets;
}

export function SpendOverTime({ history, series, metric }: { history: DayPoint[]; series: Series[]; metric: Metric }) {
  const [granularity, setGranularity] = useState<Granularity>("daily");
  const [active, setActive] = useState<number | null>(null);
  const g = GRANULARITY[granularity];
  const buckets = buildBuckets(history, granularity);
  const keys = new Set(series.map((s) => s.key));

  // Per-bucket stacks in series order; unknown agents fold into "other".
  const stacks = buckets.map((b) => {
    const by = new Map<string, number>();
    for (const [agent, v] of b.agents) {
      const k = keys.has(agent) ? agent : "other";
      by.set(k, (by.get(k) ?? 0) + (metric === "cost" ? v.cost : v.total));
    }
    return series.map((s) => ({ ...s, value: by.get(s.key) ?? 0 }));
  });
  const totals = stacks.map((st) => st.reduce((n, s) => n + s.value, 0));
  const rangeTotals = series.map((s, i) => stacks.reduce((n, st) => n + st[i].value, 0));
  const { top, ticks } = niceScale(Math.max(...totals, 0));
  const n = buckets.length;
  const tipSide = active === null ? "" : active < n / 3 ? "left" : active > (2 * n) / 3 ? "right" : "center";

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Group spend by" className="inline-flex rounded-lg bg-surface-card p-0.5">
          {(Object.keys(GRANULARITY) as Granularity[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={granularity === k}
              onClick={() => {
                setGranularity(k);
                setActive(null);
              }}
              className={`rounded-md px-3 py-1 text-[13px] font-medium transition-colors ${
                granularity === k ? "bg-canvas text-ink shadow-sm" : "text-muted hover:text-body-strong"
              }`}
            >
              {GRANULARITY[k].label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="text-[12px] text-muted-soft">{g.range}</span>
          <Legend items={series.map((s, i) => ({ label: s.label, color: s.color, value: fmt(metric, rangeTotals[i]) }))} />
        </div>
      </div>

      <div className="flex">
        {/* y axis */}
        <div className="relative mr-2 mt-2 h-52 w-12 shrink-0 text-right text-[11px] tabular-nums text-muted-soft">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
              {tickLabel(metric, t)}
            </span>
          ))}
        </div>

        {/* plot */}
        <div className="relative mt-2 h-52 min-w-0 flex-1" onMouseLeave={() => setActive(null)}>
          {ticks.map((t) => (
            <div
              key={t}
              className="absolute inset-x-0 h-px"
              style={{ bottom: `${(t / top) * 100}%`, background: t === 0 ? "var(--color-hairline)" : "var(--viz-grid)" }}
            />
          ))}
          <div className="absolute inset-0 flex">
            {buckets.map((b, i) => {
              const h = (totals[i] / top) * 100;
              const segs = stacks[i].filter((s) => s.value > 0);
              return (
                <button
                  key={b.key}
                  type="button"
                  aria-label={`${b.tipLabel}: ${fmt(metric, totals[i])}`}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className={`relative flex h-full flex-1 items-end justify-center outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                    active === i ? "bg-ink/[0.04]" : ""
                  }`}
                >
                  {h > 0 && (
                    <span
                      className="flex w-[64%] max-w-6 flex-col-reverse gap-[2px] overflow-hidden rounded-t-[4px]"
                      style={{ height: `max(${h}%, 2px)` }}
                    >
                      {segs.map((s) => (
                        <span key={s.key} className="min-h-0 w-full" style={{ flex: `${s.value} 1 0`, background: s.color }} />
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {active !== null && (
            <Tooltip
              className={`top-1 ${
                tipSide === "left" ? "" : tipSide === "right" ? "-translate-x-full" : "-translate-x-1/2"
              }`}
              // Anchor beside the hovered column, flipping sides near the edges.
              style={{ left: `${((active + (tipSide === "left" ? 1 : tipSide === "right" ? 0 : 0.5)) / n) * 100}%` }}
            >
              <div className="mb-1 font-medium text-on-dark">{buckets[active].tipLabel}</div>
              <TipRow label={metric === "cost" ? "total" : "tokens"} value={fmt(metric, totals[active])} />
              {stacks[active]
                .filter((s) => s.value > 0)
                .map((s) => (
                  <TipRow key={s.key} color={s.color} label={s.label} value={fmt(metric, s.value)} />
                ))}
              <div className="mt-1 text-[11px]">
                {buckets[active].sessions !== null
                  ? `${buckets[active].sessions} session${buckets[active].sessions === 1 ? "" : "s"}`
                  : `${buckets[active].activeDays} active day${buckets[active].activeDays === 1 ? "" : "s"}`}{" "}
                · {formatCompact(buckets[active].total)} tokens
              </div>
            </Tooltip>
          )}
        </div>
      </div>

      {/* x axis: the latest bucket, then every `tick` back; the first only if it has room */}
      <div className="relative ml-14 mt-1.5 h-4 text-[11px] text-muted-soft">
        {buckets.map((b, i) =>
          (n - 1 - i) % g.tick === 0 || (i === 0 && (n - 1) % g.tick >= Math.ceil(g.tick / 2) + 1) ? (
            <span
              key={b.key}
              className={`absolute whitespace-nowrap ${i === n - 1 ? "-translate-x-full" : i === 0 ? "" : "-translate-x-1/2"}`}
              style={{ left: `${((i + (i === n - 1 ? 1 : i === 0 ? 0 : 0.5)) / n) * 100}%` }}
            >
              {b.axisLabel}
            </span>
          ) : null,
        )}
      </div>

      <details className="mt-3 text-[12px] text-muted">
        <summary className="cursor-pointer select-none hover:text-body-strong">Show data table</summary>
        <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-hairline">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 bg-surface-soft text-muted">
              <tr>
                <th className="px-3 py-1.5 font-medium">{g.column}</th>
                {series.map((s) => (
                  <th key={s.key} className="px-3 py-1.5 text-right font-medium">{s.label}</th>
                ))}
                <th className="px-3 py-1.5 text-right font-medium">Total</th>
                <th className="px-3 py-1.5 text-right font-medium">
                  {granularity === "daily" ? "Sessions" : "Active days"}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline-soft text-body">
              {[...buckets].reverse().map((b, ri) => {
                const i = n - 1 - ri;
                return (
                  <tr key={b.key}>
                    <td className="px-3 py-1">{b.tipLabel}</td>
                    {stacks[i].map((s) => (
                      <td key={s.key} className="px-3 py-1 text-right">{s.value ? fmt(metric, s.value) : "—"}</td>
                    ))}
                    <td className="px-3 py-1 text-right font-medium text-ink">{fmt(metric, totals[i])}</td>
                    <td className="px-3 py-1 text-right">{b.sessions ?? b.activeDays}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/* ── Horizontal bar list ────────────────────────────────────────────── */

export type BarRow = {
  key: string;
  label: string;
  value: number; // bar length
  valueLabel: string; // shown at the bar tip
  meta?: string; // secondary text under the label
  color?: string;
  note?: string; // replaces the bar (e.g. "no price")
  tip?: string[]; // extra tooltip lines
};

export function BarList({ rows, mono = false }: { rows: BarRow[]; mono?: boolean }) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(...rows.map((r) => r.value), Number.EPSILON);
  return (
    <ul className="space-y-1" onMouseLeave={() => setActive(null)}>
      {rows.map((r) => (
        <li
          key={r.key}
          tabIndex={0}
          onMouseEnter={() => setActive(r.key)}
          onFocus={() => setActive(r.key)}
          onBlur={() => setActive(null)}
          className={`relative rounded-md px-2 py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 ${
            active === r.key ? "bg-ink/[0.04]" : ""
          }`}
        >
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <span className={`truncate text-[13px] text-body-strong ${mono ? "font-mono" : ""}`}>{r.label}</span>
            {r.meta && <span className="shrink-0 text-[11px] text-muted-soft">{r.meta}</span>}
          </div>
          <div className="flex items-center gap-2">
            {r.note ? (
              <span className="rounded-full bg-surface-card px-2 py-0.5 text-[11px] font-medium text-muted">{r.note}</span>
            ) : (
              <span
                // A 4px radius on a sliver draws a half-moon; small bars stay square-ish.
                className={`h-2.5 shrink-0 ${r.value / max < 0.03 ? "rounded-r-[1px]" : "rounded-r-[4px]"}`}
                style={{
                  // Tiny values keep a 3px sliver rather than a rounded blob.
                  width: `max(3px, calc((100% - 5.5rem) * ${r.value / max}))`,
                  background: r.color ?? "var(--viz-bar)",
                }}
              />
            )}
            <span className="shrink-0 text-[12px] font-medium tabular-nums text-ink">{r.valueLabel}</span>
          </div>
          {active === r.key && r.tip && r.tip.length > 0 && (
            <Tooltip className="right-2 bottom-full mb-1">
              <div className="mb-0.5 font-medium text-on-dark">{r.label}</div>
              {r.tip.map((t) => (
                <div key={t}>{t}</div>
              ))}
            </Tooltip>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ── 100% stacked bar (part-to-whole) ───────────────────────────────── */

export type Segment = { key: string; label: string; value: number; color: string; valueLabel: string; tip?: string };

export function ShareBar({ segments, height = "h-3.5" }: { segments: Segment[]; height?: string }) {
  const [active, setActive] = useState<string | null>(null);
  const total = segments.reduce((n, s) => n + s.value, 0);
  const shown = segments.filter((s) => s.value > 0);
  return (
    <div className="relative" onMouseLeave={() => setActive(null)}>
      <div className={`flex w-full gap-[2px] overflow-hidden rounded-[4px] ${height}`}>
        {shown.map((s) => (
          <span
            key={s.key}
            tabIndex={0}
            aria-label={`${s.label}: ${s.valueLabel} (${pct(s.value, total).toFixed(1)}%)`}
            onMouseEnter={() => setActive(s.key)}
            onFocus={() => setActive(s.key)}
            onBlur={() => setActive(null)}
            className={`min-w-[3px] outline-none transition-opacity focus-visible:opacity-80 ${
              active && active !== s.key ? "opacity-60" : ""
            }`}
            style={{ flex: `${s.value} 1 0`, background: s.color }}
          />
        ))}
      </div>
      {active && (
        <Tooltip className="bottom-full left-0 mb-2">
          {shown
            .filter((s) => s.key === active)
            .map((s) => (
              <div key={s.key}>
                <TipRow color={s.color} label={s.label} value={s.valueLabel} />
                <div className="text-[11px]">
                  {pct(s.value, total).toFixed(1)}% of total{s.tip ? ` · ${s.tip}` : ""}
                </div>
              </div>
            ))}
        </Tooltip>
      )}
    </div>
  );
}

/* ── Token mix per model ─────────────────────────────────────────────── */

export const TOKEN_SERIES = [
  { key: "output", label: "Output", color: "var(--viz-tok-output)" },
  { key: "input", label: "Input", color: "var(--viz-tok-input)" },
  { key: "cacheWrite", label: "Cache write", color: "var(--viz-tok-cache-write)" },
  { key: "cacheRead", label: "Cache read", color: "var(--viz-tok-cache-read)" },
] as const;

type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number };

export function TokenMix({ rows }: { rows: { key: string; label: string; tokens: Tokens; total: number }[] }) {
  return (
    <div className="space-y-3">
      <Legend items={TOKEN_SERIES.map((t) => ({ label: t.label, color: t.color }))} />
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="mb-1 flex items-baseline justify-between gap-3">
              <span className="truncate font-mono text-[12px] text-body-strong">{r.label}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-soft">
                {formatCompact(r.total)} · {r.total ? Math.round((r.tokens.cacheRead / r.total) * 100) : 0}% cache reads
              </span>
            </div>
            <ShareBar
              height="h-2.5"
              segments={TOKEN_SERIES.map((t) => ({
                key: t.key,
                label: t.label,
                value: r.tokens[t.key],
                color: t.color,
                valueLabel: formatNumber(r.tokens[t.key]),
              }))}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
