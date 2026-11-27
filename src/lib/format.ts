import { format, formatDistanceToNowStrict } from "date-fns";

export function timeAgo(iso?: string): string {
  if (!iso) return "Never";
  return formatDistanceToNowStrict(new Date(iso), { addSuffix: true });
}

export function formatDate(iso?: string, pattern = "MMM d, yyyy"): string {
  if (!iso) return "—";
  return format(new Date(iso), pattern);
}

export function formatDateTime(iso?: string): string {
  return formatDate(iso, "MMM d, HH:mm");
}

export function formatTime(iso?: string): string {
  return formatDate(iso, "HH:mm:ss");
}

/** 75 -> "1m 15s", 3700 -> "1h 1m" */
export function formatDuration(seconds?: number): string {
  if (seconds === undefined || seconds === null) return "—";
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat("en-US");
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export const formatCompact = (n: number) => compact.format(n);
export const formatNumber = (n: number) => integer.format(n);
export const formatUsd = (n: number) => usd.format(n);
export const formatPercent = (ratio: number, digits = 1) => `${(ratio * 100).toFixed(digits)}%`;

export function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
