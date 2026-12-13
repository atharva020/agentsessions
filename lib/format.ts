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

// US dollars for cost figures. Sub-cent amounts show as "<$0.01" rather than
// rounding to a misleading $0.00; null (no price data) shows as an em dash.
export function formatUSD(n: number | null): string {
  if (n === null) return "—";
  if (n === 0) return "$0";
  if (n < 0.01) return "<$0.01";
  if (n < 1000) return `$${n.toFixed(2)}`;
  return `$${NUMBER.format(Math.round(n))}`;
}
