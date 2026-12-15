// Compact token/number formatting shared by server and client components.
// Kept free of node imports so client components can use it too.

export function formatCompact(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${trim(n / 1000)}K`;
  if (n < 1_000_000_000) return `${trim(n / 1_000_000)}M`;
  return `${trim(n / 1_000_000_000)}B`;
}

function trim(v: number): string {
  // One decimal, but drop a trailing ".0".
  return v.toFixed(1).replace(/\.0$/, "");
}

// One fixed locale: server and browser must render identical text, or
// React's hydration check fails (e.g. en-IN groups digits as 11,57,896).
const NUMBER = new Intl.NumberFormat("en-US");

export function formatNumber(n: number): string {
  return NUMBER.format(n);
}

export function pct(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

// A share as text with `digits` decimals; a real share never rounds down to "0%".
export function shareText(part: number, whole: number, digits = 0): string {
  const v = pct(part, whole);
  const floor = 10 ** -digits;
  return part > 0 && v < floor ? `<${floor}%` : `${v.toFixed(digits)}%`;
}

// US dollars for cost figures. Sub-cent amounts show as "<$0.01" rather than
// rounding to a misleading $0.00; null (no price data) shows as an em dash.
export function formatUSD(n: number | null): string {
  if (n === null) return "—";
  if (n === 0) return "$0";
  if (n < 0.01) return "<$0.01";
  if (n < 1000) return `$${n.toFixed(2)}`;
  return `$${NUMBER.format(Math.round(n))}`;
}

// Budget limits are usually whole dollars: "$150", not "$150.00".
export function formatLimit(n: number): string {
  return Number.isInteger(n) ? `$${NUMBER.format(n)}` : formatUSD(n);
}

// "2d ago" relative to `now`. Pages pass the server's render time as `now`,
// so the server and the browser print the same text.
export function relativeTime(ms: number, now: number): string {
  const min = Math.round((now - ms) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day}d ago`;
  const mo = Math.round(day / 30);
  if (mo < 12) return `${mo}mo ago`;
  return `${Math.round(mo / 12)}y ago`;
}

// "Dec 11, 2026, 3:42 PM" in one fixed locale (see NUMBER above).
export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// "2h 14m", "45m", "3d 2h".
export function formatDuration(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return min % 60 ? `${hr}h ${min % 60}m` : `${hr}h`;
  const day = Math.floor(hr / 24);
  return hr % 24 ? `${day}d ${hr % 24}h` : `${day}d`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${trim(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${trim(n / 1024 ** 2)} MB`;
  return `${trim(n / 1024 ** 3)} GB`;
}
