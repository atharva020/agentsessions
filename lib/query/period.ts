// The Analytics page's period filter: one window for every number on the
// page, carried in the URL (?period=30d) so a view can be linked to.

export const PERIODS = {
  "7d": { days: 7, label: "7 days", range: "Last 7 days" },
  "30d": { days: 30, label: "30 days", range: "Last 30 days" },
  "90d": { days: 90, label: "90 days", range: "Last 90 days" },
  "12m": { days: 365, label: "12 months", range: "Last 12 months" },
  all: { days: "all", label: "All time", range: "All time" },
} as const;

export type PeriodKey = keyof typeof PERIODS;
export const DEFAULT_PERIOD: PeriodKey = "30d";

export function parsePeriod(v: string | string[] | undefined): PeriodKey {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s in PERIODS ? (s as PeriodKey) : DEFAULT_PERIOD;
}
