// The statistics behind the Analytics charts: session distribution, the
// activity calendar, and the token-type spend split.
import { describe, expect, it } from "vitest";
import { isoDay, parseDay } from "@/lib/query/buckets";
import { calendar, distribution, lastWeeks, logEdges, quantile, rhythm, tokenSplit } from "@/lib/query/stats";

// Consecutive days from `start` with the given values.
function run(start: string, values: number[]) {
  const d = parseDay(start);
  return values.map((value, i) => {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
    return { date: isoDay(day), value };
  });
}

describe("distribution", () => {
  it("interpolates quantiles", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0.9)).toBeCloseTo(3.7, 9);
    expect(quantile([], 0.5)).toBe(0);
  });

  it("bins on a 1–3–10 ladder that just covers the values", () => {
    expect(logEdges(0.05, 40)).toEqual([0.03, 0.1, 0.3, 1, 3, 10, 30, 100]);
    expect(logEdges(1, 10)).toEqual([1, 3, 10, 30]); // the max sits inside the last bin
  });

  it("falls back to whole decades for very wide ranges", () => {
    expect(logEdges(0.001, 5000)).toEqual([0.001, 0.01, 0.1, 1, 10, 100, 1000, 10000]);
  });

  it("counts and sums each bin, keeping empty bins inside the range", () => {
    const d = distribution([0, 0.2, 0.5, 2, 2.5, 9, 40])!;
    expect(d.count).toBe(6); // zero has no cost to place
    expect(d.bins.map((b) => [b.lo, b.count])).toEqual([
      [0.1, 1],
      [0.3, 1],
      [1, 2],
      [3, 1],
      [10, 0],
      [30, 1],
    ]);
    expect(d.bins[2].sum).toBe(4.5);
    expect(d.median).toBe(2.25);
    expect(d.max).toBe(40);
    expect(d.top).toBeNull(); // too few sessions for a top 10%
  });

  it("reports the share the top 10% of sessions carry", () => {
    const d = distribution(Array.from({ length: 20 }, (_, i) => i + 1))!;
    expect(d.top).toEqual({ n: 2, share: 39 / 210 });
  });

  it("has nothing to show without positive values", () => {
    expect(distribution([0, 0])).toBeNull();
  });
});

describe("activity calendar", () => {
  it("lays days out in Monday-first weeks with quartile levels", () => {
    // Wed 2026-12-02 … Tue 2026-12-08
    const cal = calendar(run("2026-12-02", [0, 1, 2, 3, 4, 0, 8]));
    expect(cal.weeks).toHaveLength(2);
    expect(cal.weeks[0].slice(0, 2)).toEqual([null, null]);
    expect(cal.weeks[0].map((c) => c?.level ?? null)).toEqual([null, null, 0, 1, 2, 3, 4]);
    expect(cal.weeks[1].map((c) => c?.date ?? null)).toEqual(["2026-12-07", "2026-12-08", null, null, null, null, null]);
    expect(cal.weeks[1][1]?.level).toBe(4);
    expect(cal.levelMax).toEqual([0, 1, 2, 3, 8]);
    expect(cal.months).toEqual([{ week: 0, label: "Dec" }]);
  });

  it("a single active day is the top level, not the bottom one", () => {
    const cal = calendar(run("2026-12-07", [0, 5, 0]));
    expect(cal.weeks[0][1]?.level).toBe(4);
  });

  it("drops a month label crowded by the next and marks January with its year", () => {
    expect(calendar(run("2026-11-28", new Array(14).fill(1))).months).toEqual([{ week: 1, label: "Dec" }]);
    const months = calendar(run("2026-12-07", new Array(40).fill(1))).months;
    expect(months).toEqual([
      { week: 0, label: "Dec" },
      { week: 3, label: "Jan", year: 2027 }, // the week of Dec 28 holds Jan 1
    ]);
  });

  it("summarizes the rhythm: active days, streak, busiest weekday, peak", () => {
    // Mon 2026-12-07 … Mon 2026-12-14
    const r = rhythm(run("2026-12-07", [1, 1, 0, 1, 1, 1, 0, 5]));
    expect(r).toEqual({
      totalDays: 8,
      activeDays: 6,
      longestStreak: 3,
      busiestWeekday: { day: 0, avg: 3 }, // Mondays: (1 + 5) / 2
      peak: { date: "2026-12-14", value: 5 },
      byWeekday: [3, 1, 0, 1, 1, 1, 0],
    });
  });

  it("caps long ranges at whole weeks, starting on a Monday", () => {
    const days = run("2025-01-01", new Array(500).fill(1));
    const last = lastWeeks(days, 53);
    expect(parseDay(last[0].date).getDay()).toBe(1);
    expect(last[last.length - 1]).toBe(days[days.length - 1]);
    expect(last.length).toBeGreaterThan(52 * 7);
    expect(last.length).toBeLessThanOrEqual(53 * 7);
  });
});

describe("token-type spend split", () => {
  const price = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
  const M = 1_000_000;

  it("prices each type, then scales to the cost ccusage reported", () => {
    const split = tokenSplit(
      [
        // Billed at twice list price (a long-context tier): the split keeps its shape.
        { model: "a", tokens: { output: M, input: M, cacheWrite: 0, cacheRead: 10 * M }, cost: 42 },
        { model: "unknown", tokens: { output: 0, input: 5 * M, cacheWrite: 0, cacheRead: 0 }, cost: 8 },
      ],
      { a: price, unknown: null },
    );
    expect(split.tokens).toEqual({ output: M, input: 6 * M, cacheWrite: 0, cacheRead: 10 * M });
    expect(split.spend).toEqual({ output: 30, input: 6, cacheWrite: 0, cacheRead: 6 });
    expect(split.coverage).toBeCloseTo(42 / 50, 9);
    // Cache reads billed as input would have cost (3 - 0.3) per M more, at 2x.
    expect(split.cacheSavings).toBeCloseTo(54, 9);
  });

  it("charges cache writes' premium against the saving", () => {
    const split = tokenSplit(
      [{ model: "a", tokens: { output: 0, input: 0, cacheWrite: 4 * M, cacheRead: 10 * M }, cost: 18 }],
      { a: price },
    );
    // est. 15 + 3 = 18 → scale 1; saved 27 − 4 × 0.75 = 24
    expect(split.cacheSavings).toBeCloseTo(24, 9);
  });

  it("has no spend split without prices", () => {
    const split = tokenSplit([{ model: "a", tokens: { output: 1, input: 1, cacheWrite: 0, cacheRead: 0 }, cost: null }], {});
    expect(split).toMatchObject({ spend: null, coverage: 0, cacheSavings: null });
  });
});
