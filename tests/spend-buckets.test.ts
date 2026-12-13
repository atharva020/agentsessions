// Grouping the period's days into the spend chart's daily / weekly / monthly
// columns, and which of those a period offers.
import { describe, expect, it } from "vitest";
import {
  allowedGranularities,
  bucketAverage,
  buildBuckets,
  defaultGranularity,
  type DayPoint,
} from "@/lib/query/buckets";

// A continuous run of days from `start`, each costing $1 on Claude Code.
function days(start: string, count: number): DayPoint[] {
  const [y, m, d] = start.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(y, m - 1, d + i);
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return { date: iso, total: 100, cost: 1, sessions: 1, agents: [{ agent: "claude", total: 100, cost: 1 }] };
  });
}

const cost = (b: { agents: Map<string, { cost: number }> }) => [...b.agents.values()].reduce((n, a) => n + a.cost, 0);

describe("spend buckets", () => {
  it("daily is one column per day of the period", () => {
    const b = buildBuckets(days("2026-11-01", 30), "daily");
    expect(b).toHaveLength(30);
    expect(b[29]).toMatchObject({ key: "2026-11-30", sessions: 1, full: true, cost: 1 });
  });

  it("weekly groups Monday to Sunday and marks partial weeks", () => {
    // Thu 2026-11-12 … Wed 2026-12-09 (2026-12-07 is a Monday).
    const b = buildBuckets(days("2026-11-12", 28), "weekly");
    expect(b.map((x) => x.key)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"]);
    expect(b[0]).toMatchObject({ days: 4, full: false, tipLabel: "Week of Nov 9 (from Nov 12)" });
    expect(cost(b[1])).toBe(7);
    const last = b[4];
    expect(cost(last)).toBe(3); // Mon–Wed so far
    expect(last.tipLabel).toBe("Week of Dec 7 (so far)");
    expect(last.sessions).toBeNull(); // sessions span days, so weeks show active days
    expect(last.activeDays).toBe(3);
  });

  it("monthly groups calendar months and labels January with its year", () => {
    const b = buildBuckets(days("2025-11-15", 400), "monthly");
    expect(b.map((x) => x.key)[0]).toBe("2025-11");
    expect(b[0]).toMatchObject({ full: false, tipLabel: "November 2025 (from Nov 15)" });
    const jan = b.find((x) => x.key === "2026-01");
    expect(jan?.axisLabel).toBe("Jan 2026");
    expect(cost(b.find((x) => x.key === "2026-02")!)).toBe(28);
    expect(b[b.length - 1].tipLabel).toMatch(/\(so far\)$/);
  });
});

describe("granularity per period", () => {
  it("offers only what gives 3 to 92 columns", () => {
    expect(allowedGranularities(days("2026-12-07", 7))).toEqual(["daily"]);
    expect(allowedGranularities(days("2026-11-08", 30))).toEqual(["daily", "weekly"]);
    expect(allowedGranularities(days("2026-09-09", 90))).toEqual(["daily", "weekly", "monthly"]);
    expect(allowedGranularities(days("2025-12-14", 365))).toEqual(["weekly", "monthly"]);
  });

  it("defaults to the finest view with 60 columns or fewer", () => {
    expect(defaultGranularity(days("2026-11-08", 30))).toBe("daily");
    expect(defaultGranularity(days("2026-09-09", 90))).toBe("weekly");
    expect(defaultGranularity(days("2025-12-14", 365))).toBe("weekly");
    expect(defaultGranularity(days("2024-12-14", 730))).toBe("monthly");
  });
});

describe("reference line", () => {
  it("is the mean per day across the whole period", () => {
    const series = days("2026-12-01", 4).map((d, i) => ({ ...d, cost: i === 0 ? 8 : 0 }));
    expect(bucketAverage(buildBuckets(series, "daily"), "daily", (b) => b.cost)).toBe(2);
  });

  it("ignores partial weeks, and needs two full ones", () => {
    const b = buildBuckets(days("2026-11-12", 28), "weekly"); // partial, 3 full, so far
    expect(bucketAverage(b, "weekly", (x) => x.cost)).toBe(7);
    expect(bucketAverage(buildBuckets(days("2026-11-30", 10), "weekly"), "weekly", (x) => x.cost)).toBeNull();
  });
});
