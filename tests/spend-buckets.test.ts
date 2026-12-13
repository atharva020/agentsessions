// Grouping daily usage into the spend chart's daily / weekly / monthly columns.
import { describe, expect, it } from "vitest";
import { buildBuckets, type DayPoint } from "@/app/analytics/charts";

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
  it("daily keeps the last 30 days", () => {
    const b = buildBuckets(days("2026-10-01", 60), "daily");
    expect(b).toHaveLength(30);
    expect(b[29].key).toBe("2026-11-29");
    expect(b[29].sessions).toBe(1);
  });

  it("weekly groups Monday to Sunday and keeps the last 12 weeks", () => {
    // 2026-12-07 is a Monday; history ends Wednesday 2026-12-09.
    const b = buildBuckets(days("2026-08-01", 131), "weekly");
    expect(b).toHaveLength(12);
    const last = b[11];
    expect(last.key).toBe("2026-12-07");
    expect(cost(last)).toBe(3); // Mon–Wed so far
    expect(last.tipLabel).toBe("Week of Dec 7 (so far)");
    expect(cost(b[10])).toBe(7);
    expect(last.sessions).toBeNull(); // sessions span days, so weeks show active days
    expect(last.activeDays).toBe(3);
  });

  it("monthly groups calendar months and keeps the last 12", () => {
    const b = buildBuckets(days("2025-11-15", 400), "monthly");
    expect(b).toHaveLength(12);
    expect(b.map((x) => x.key)[0]).toBe("2026-01");
    expect(b[0].axisLabel).toBe("Jan 2026"); // the year marks January
    expect(cost(b[1])).toBe(28); // February 2026
    expect(b[11].tipLabel).toMatch(/\(so far\)$/);
  });
});
