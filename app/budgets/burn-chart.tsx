"use client";

// Charts for one budget. Weekly and monthly: a burn-up of spend so far as a
// filled line, the forecast to the period's end as a dashed continuation,
// and the limit as a reference line. Daily: the last two weeks as columns
// against the limit. Same mark specs as the Analytics charts: 2px lines,
// bars <= 24px with a 4px rounded end, hairline grid, text in text tokens,
// a tooltip on every day, a data table.

import { useState } from "react";
import { formatLimit, formatUSD } from "@/lib/format";
import type { BudgetStatus } from "@/lib/budgets/evaluate";
import { shortDate } from "@/lib/query/buckets";
import { DetailsSummary, Legend, niceScale, TipRow, Tooltip } from "../analytics/charts";

const LINE = "var(--viz-bar)";
const REF = "var(--viz-ref)";

const tick = (t: number) => (t === 0 ? "$0" : `$${Number.isInteger(t) ? t.toLocaleString("en-US") : t}`);

// How far through today the report was taken (0-1), so today's point sits
// where "now" is rather than at the day's end.
function dayFraction(iso: string): number {
  const d = new Date(iso);
  return Math.min(1, Math.max(0.05, (d.getHours() * 60 + d.getMinutes()) / 1440));
}

export function BurnChart({ status, generatedAt }: { status: BudgetStatus; generatedAt: string }) {
  const [active, setActive] = useState<number | null>(null);
  const { days, budget } = status;
  const n = days.length;
  const todayIdx = days.findIndex((d) => d.date === status.today);
  const spent = status.spent ?? 0;
  const forecast = status.forecast ?? spent;
  const { top, ticks } = niceScale(Math.max(budget.amount, forecast, spent) * 1.04);
  const y = (v: number) => 100 - (v / top) * 100;

  // x runs over day boundaries: day i spans [i, i+1].
  const actual: [number, number][] = [[0, 0]];
  days.forEach((d, i) => {
    if (d.cumulative === null) return;
    actual.push([i === todayIdx ? i + dayFraction(generatedAt) : i + 1, d.cumulative]);
  });
  const now = actual[actual.length - 1];
  const projected: [number, number][] = [now];
  days.forEach((d, i) => {
    if (d.projected !== null) projected.push([i + 1, d.projected]);
  });

  const path = (pts: [number, number][]) => pts.map(([x, v], i) => `${i ? "L" : "M"}${x} ${y(v)}`).join(" ");
  const area = `${path(actual)} L${now[0]} 100 L0 100 Z`;
  const tipAlign = active === null ? "center" : active < n / 3 ? "left" : active > (2 * n) / 3 ? "right" : "center";

  return (
    <div>
      <Legend
        items={[
          { label: "Spent", color: LINE, value: formatUSD(spent) },
          { label: "Forecast", color: LINE, value: formatUSD(forecast), line: true },
          { label: "Budget", color: REF, value: formatLimit(budget.amount), line: true },
        ]}
      />
      <div className="mt-3 flex">
        <div className="relative mr-2 h-36 w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-soft">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
              {tick(t)}
            </span>
          ))}
        </div>
        <div className="relative h-36 min-w-0 flex-1" onMouseLeave={() => setActive(null)}>
          {ticks.map((t) => (
            <div
              key={t}
              className="absolute inset-x-0 h-px"
              style={{ bottom: `${(t / top) * 100}%`, background: t === 0 ? "var(--color-hairline)" : "var(--viz-grid)" }}
            />
          ))}
          <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            <path d={area} fill={LINE} opacity={0.12} />
            <path d={path(projected)} fill="none" stroke={LINE} strokeWidth={2} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
            <path d={path(actual)} fill="none" stroke={LINE} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <line
              x1={0}
              x2={n}
              y1={y(budget.amount)}
              y2={y(budget.amount)}
              stroke={REF}
              strokeWidth={1.5}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
            {active !== null && (
              <line x1={active + 0.5} x2={active + 0.5} y1={0} y2={100} stroke="var(--color-hairline)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            )}
          </svg>
          {/* "now": an HTML dot so it stays round when the SVG stretches */}
          <span
            aria-hidden
            className="absolute h-2 w-2 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-surface"
            style={{ left: `${(now[0] / n) * 100}%`, bottom: `${(now[1] / top) * 100}%`, background: LINE }}
          />
          <div className="absolute inset-0 flex">
            {days.map((d, i) => (
              <button
                key={d.date}
                type="button"
                aria-label={`${shortDate(d.date, true)}: ${
                  d.cumulative !== null ? `${formatUSD(d.spent)} spent, ${formatUSD(d.cumulative)} so far` : `forecast ${formatUSD(d.projected)}`
                }`}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="h-full flex-1 outline-none focus-visible:bg-ink/[0.04]"
              />
            ))}
          </div>
          {active !== null && (
            <Tooltip
              className={`top-1 ${tipAlign === "center" ? "-translate-x-1/2" : tipAlign === "right" ? "-translate-x-full" : ""}`}
              style={{ left: `${((active + (tipAlign === "left" ? 1 : tipAlign === "center" ? 0.5 : 0)) / n) * 100}%` }}
            >
              <div className="mb-1 font-medium text-on-inverse">
                {shortDate(days[active].date, true)}
                {active === todayIdx ? " · today" : ""}
              </div>
              {days[active].spent !== null && <TipRow label="that day" value={formatUSD(days[active].spent)} />}
              {days[active].cumulative !== null && <TipRow color={LINE} label="spent so far" value={formatUSD(days[active].cumulative)} />}
              {days[active].projected !== null && <TipRow color={LINE} label="forecast total" value={formatUSD(days[active].projected)} />}
            </Tooltip>
          )}
        </div>
      </div>
      <div className="relative ml-12 mt-1.5 h-4 text-[11px] text-muted-soft">
        <span className="absolute left-0">{shortDate(days[0].date)}</span>
        {todayIdx > 1 && todayIdx < n - 2 && (
          <span className="absolute -translate-x-1/2 font-medium text-muted" style={{ left: `${((todayIdx + 0.5) / n) * 100}%` }}>
            Today
          </span>
        )}
        <span className="absolute right-0">{shortDate(days[n - 1].date)}</span>
      </div>

      <details className="group/table mt-3 text-[12px] text-muted">
        <DetailsSummary>Show data table</DetailsSummary>
        <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-hairline">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 bg-surface-soft text-muted">
              <tr>
                <th className="px-3 py-1.5 font-medium">Day</th>
                <th className="px-3 py-1.5 text-right font-medium">Spent</th>
                <th className="px-3 py-1.5 text-right font-medium">So far</th>
                <th className="px-3 py-1.5 text-right font-medium">Forecast</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline-soft text-body">
              {days.map((d) => (
                <tr key={d.date}>
                  <td className="px-3 py-1">{shortDate(d.date, true)}</td>
                  <td className="px-3 py-1 text-right">{d.spent === null ? "—" : formatUSD(d.spent)}</td>
                  <td className="px-3 py-1 text-right">{d.cumulative === null ? "—" : formatUSD(d.cumulative)}</td>
                  <td className="px-3 py-1 text-right">{d.projected === null ? "—" : formatUSD(d.projected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export function RecentDays({ status }: { status: BudgetStatus }) {
  const [active, setActive] = useState<number | null>(null);
  const days = status.recent ?? [];
  const amount = status.budget.amount;
  const n = days.length;
  const past = days.slice(0, -1);
  const overDays = past.filter((d) => d.spent > amount).length;
  const { top, ticks } = niceScale(Math.max(amount, ...days.map((d) => d.spent)) * 1.04);
  const tipAlign = active === null ? "center" : active < n / 3 ? "left" : active > (2 * n) / 3 ? "right" : "center";

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <Legend
          items={[
            { label: "Spend per day", color: LINE },
            { label: "Limit", color: REF, value: formatLimit(amount), line: true },
          ]}
        />
        <span className="text-[12px] text-muted">
          Over the limit on <span className="font-medium text-body-strong">{overDays}</span> of the last {past.length} days
        </span>
      </div>
      <div className="mt-3 flex">
        <div className="relative mr-2 h-36 w-10 shrink-0 text-right text-[11px] tabular-nums text-muted-soft">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
              {tick(t)}
            </span>
          ))}
        </div>
        <div className="relative h-36 min-w-0 flex-1" onMouseLeave={() => setActive(null)}>
          {ticks.map((t) => (
            <div
              key={t}
              className="absolute inset-x-0 h-px"
              style={{ bottom: `${(t / top) * 100}%`, background: t === 0 ? "var(--color-hairline)" : "var(--viz-grid)" }}
            />
          ))}
          <div className="absolute inset-0 flex">
            {days.map((d, i) => {
              const today = i === n - 1;
              return (
                <button
                  key={d.date}
                  type="button"
                  aria-label={`${shortDate(d.date, true)}${today ? " (today so far)" : ""}: ${formatUSD(d.spent)}`}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className={`relative flex h-full flex-1 items-end justify-center outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
                    active === i ? "bg-ink/[0.05]" : ""
                  }`}
                >
                  {d.spent > 0 && (
                    <span
                      className="w-[60%] max-w-6 rounded-t-[4px]"
                      style={{
                        height: `max(${(d.spent / top) * 100}%, 2px)`,
                        background: LINE,
                        opacity: today ? 0.45 : 1,
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 z-10 h-0 border-t-[1.5px] border-dashed"
            style={{ bottom: `${(amount / top) * 100}%`, borderColor: REF }}
          />
          {active !== null && (
            <Tooltip
              className={`top-1 ${tipAlign === "center" ? "-translate-x-1/2" : tipAlign === "right" ? "-translate-x-full" : ""}`}
              style={{ left: `${((active + (tipAlign === "left" ? 1 : tipAlign === "center" ? 0.5 : 0)) / n) * 100}%` }}
            >
              <div className="mb-1 font-medium text-on-inverse">
                {shortDate(days[active].date, true)}
                {active === n - 1 ? " · today so far" : ""}
              </div>
              <TipRow color={LINE} label="spent" value={formatUSD(days[active].spent)} />
              <div className="mt-1 text-[11px]">
                {days[active].spent > amount
                  ? `${formatUSD(days[active].spent - amount)} over the limit`
                  : `${formatUSD(amount - days[active].spent)} under the limit`}
              </div>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="relative ml-12 mt-1.5 h-4 text-[11px] text-muted-soft">
        {n > 0 && <span className="absolute left-0">{shortDate(days[0].date)}</span>}
        <span className="absolute right-0 font-medium text-muted">Today</span>
      </div>

      <details className="group/table mt-3 text-[12px] text-muted">
        <DetailsSummary>Show data table</DetailsSummary>
        <div className="mt-2 max-h-56 overflow-auto rounded-lg border border-hairline">
          <table className="w-full text-left tabular-nums">
            <thead className="sticky top-0 bg-surface-soft text-muted">
              <tr>
                <th className="px-3 py-1.5 font-medium">Day</th>
                <th className="px-3 py-1.5 text-right font-medium">Spent</th>
                <th className="px-3 py-1.5 text-right font-medium">Against the limit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline-soft text-body">
              {[...days].reverse().map((d, ri) => (
                <tr key={d.date}>
                  <td className="px-3 py-1">
                    {shortDate(d.date, true)}
                    {ri === 0 ? " (so far)" : ""}
                  </td>
                  <td className="px-3 py-1 text-right">{formatUSD(d.spent)}</td>
                  <td className="px-3 py-1 text-right">
                    {d.spent > amount ? `${formatUSD(d.spent - amount)} over` : `${formatUSD(amount - d.spent)} under`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
