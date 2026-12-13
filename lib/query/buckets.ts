// Groups the Analytics day series into the spend chart's daily, weekly or
// monthly columns. Pure and client-safe, so the server (sparklines) and the
// chart (granularity toggle) bucket identically.

export type DayPoint = {
  date: string; // YYYY-MM-DD, local
  total: number;
  cost: number | null;
  sessions: number;
  agents: { agent: string; total: number; cost: number | null }[];
};

export type Granularity = "daily" | "weekly" | "monthly";
export const GRANULARITIES: Granularity[] = ["daily", "weekly", "monthly"];

// One column of the chart: a day, a week (Monday start) or a month.
export type Bucket = {
  key: string; // the day, the week's Monday, or YYYY-MM
  axisLabel: string;
  tipLabel: string;
  days: number; // days of the series inside this bucket
  full: boolean; // covers the whole week or month (always true for days)
  sessions: number | null; // only for days; sessions span days, so sums would double count
  activeDays: number;
  total: number;
  cost: number;
  agents: Map<string, { total: number; cost: number }>;
};

// Dates are YYYY-MM-DD local days; build Date objects from the parts so the
// server and the browser bucket identically whatever their time zones.
export function parseDay(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shortDate(iso: string, weekday = false): string {
  return parseDay(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(weekday ? { weekday: "short" } : {}),
  });
}

function bucketKey(date: string, g: Granularity): string {
  if (g === "daily") return date;
  if (g === "monthly") return date.slice(0, 7);
  const d = parseDay(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
  return isoDay(d);
}

function fullLength(key: string, g: Granularity): number {
  if (g === "daily") return 1;
  if (g === "weekly") return 7;
  const d = parseDay(`${key}-01`);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
}

// `first` is the bucket's first day in the series, for partial buckets.
function labels(b: Bucket, g: Granularity, first: string, isLast: boolean): { axisLabel: string; tipLabel: string } {
  const suffix = isLast ? " (so far)" : b.full ? "" : ` (from ${shortDate(first)})`;
  if (g === "monthly") {
    const d = parseDay(`${b.key}-01`);
    const month = d.toLocaleDateString("en-US", { month: "short" });
    return {
      axisLabel: d.getMonth() === 0 ? `${month} ${d.getFullYear()}` : month,
      tipLabel: `${d.toLocaleDateString("en-US", { month: "long", year: "numeric" })}${suffix}`,
    };
  }
  if (g === "weekly") return { axisLabel: shortDate(b.key), tipLabel: `Week of ${shortDate(b.key)}${suffix}` };
  return { axisLabel: shortDate(b.key), tipLabel: shortDate(b.key, true) };
}

// Every bucket the series touches, oldest first. The series is continuous,
// so insertion order is time order.
export function buildBuckets(series: DayPoint[], g: Granularity): Bucket[] {
  const byKey = new Map<string, { bucket: Bucket; first: string }>();
  for (const d of series) {
    const key = bucketKey(d.date, g);
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        first: d.date,
        bucket: {
          key,
          axisLabel: "",
          tipLabel: "",
          days: 0,
          full: false,
          sessions: g === "daily" ? 0 : null,
          activeDays: 0,
          total: 0,
          cost: 0,
          agents: new Map(),
        },
      };
      byKey.set(key, entry);
    }
    const b = entry.bucket;
    b.days += 1;
    b.total += d.total;
    b.cost += d.cost ?? 0;
    if (b.sessions !== null) b.sessions += d.sessions;
    if (d.total > 0) b.activeDays += 1;
    for (const a of d.agents) {
      const acc = b.agents.get(a.agent) ?? { total: 0, cost: 0 };
      acc.total += a.total;
      acc.cost += a.cost ?? 0;
      b.agents.set(a.agent, acc);
    }
  }
  const entries = [...byKey.values()];
  return entries.map(({ bucket, first }, i) => {
    bucket.full = bucket.days === fullLength(bucket.key, g);
    return Object.assign(bucket, labels(bucket, g, first, i === entries.length - 1));
  });
}

export function bucketCount(series: DayPoint[], g: Granularity): number {
  return new Set(series.map((d) => bucketKey(d.date, g))).size;
}

// A granularity is offered when it gives a real trend (3+ columns) that
// still fits as columns (no more than ~3 months of days).
const MIN_COLUMNS = 3;
const MAX_COLUMNS = 92;

export function allowedGranularities(series: DayPoint[]): Granularity[] {
  const ok = GRANULARITIES.filter((g) => {
    const n = bucketCount(series, g);
    return n >= MIN_COLUMNS && n <= MAX_COLUMNS;
  });
  return ok.length ? ok : ["daily"];
}

// The finest granularity that keeps columns readable (60 or fewer).
export function defaultGranularity(series: DayPoint[]): Granularity {
  const ok = allowedGranularities(series);
  return ok.find((g) => bucketCount(series, g) <= 60) ?? ok[ok.length - 1];
}

// The typical column, for a reference line: per day across the whole series,
// or the mean of complete weeks/months (partial ones would drag it down).
export function bucketAverage(buckets: Bucket[], g: Granularity, value: (b: Bucket) => number): number | null {
  if (g === "daily") {
    return buckets.length ? buckets.reduce((n, b) => n + value(b), 0) / buckets.length : null;
  }
  const full = buckets.filter((b, i) => b.full && i < buckets.length - 1);
  return full.length >= 2 ? full.reduce((n, b) => n + value(b), 0) / full.length : null;
}
