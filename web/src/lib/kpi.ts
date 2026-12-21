import type { KpiEntry } from "../api/types";

export type KpiMetric = "csat" | "fcr" | "aht";

export type KpiTrend = {
  latest: number | null;
  previous: number | null;
  delta: number | null;
  direction: "up" | "down" | "flat" | null;
  improved: boolean | null;
};

/** Parse AHT as `m:ss` (e.g. `4:30`) or plain seconds. Empty input is null. */
export function parseAht(input: string): number | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    return Number.isFinite(seconds) ? seconds : null;
  }
  const match = raw.match(/^(\d+):([0-5]\d)$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Format seconds as `m:ss`, e.g. 252 → `4:12`. */
export function formatAht(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function kpiValue(entry: KpiEntry, metric: KpiMetric): number | null {
  if (metric === "csat") return entry.csat ?? null;
  if (metric === "fcr") return entry.fcr ?? null;
  return entry.ahtSeconds ?? null;
}

export function kpiSeries(entries: KpiEntry[], metric: KpiMetric): { date: string; value: number }[] {
  return entries
    .filter((entry) => kpiValue(entry, metric) != null)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map((entry) => ({ date: entry.date, value: kpiValue(entry, metric)! }));
}

export function kpiTrend(series: { value: number }[], lowerIsBetter = false): KpiTrend {
  if (series.length === 0) {
    return { latest: null, previous: null, delta: null, direction: null, improved: null };
  }
  const latest = series[series.length - 1]!.value;
  const previous = series.length > 1 ? series[series.length - 2]!.value : null;
  if (previous == null) {
    return { latest, previous: null, delta: null, direction: null, improved: null };
  }
  const delta = latest - previous;
  const direction = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const improved = delta === 0 ? null : lowerIsBetter ? delta < 0 : delta > 0;
  return { latest, previous, delta, direction, improved };
}

export function lastSparkValues(series: { value: number }[], count = 6): number[] {
  return series.slice(-count).map((row) => row.value);
}

export function sparklinePoints(values: number[], width = 72, height = 24, pad = 2): string {
  if (values.length === 0) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : pad + (index * (width - pad * 2)) / (values.length - 1);
    const y = pad + (1 - (value - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

export function formatKpiDelta(metric: KpiMetric, delta: number): string {
  if (metric === "aht") {
    const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
    return `${sign}${formatAht(Math.abs(delta))}`;
  }
  const rounded = Math.round(delta * 10) / 10;
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
  return `${sign}${Math.abs(rounded)}`;
}

export function averageMetric(entries: KpiEntry[], metric: KpiMetric): number | null {
  const values = entries.map((entry) => kpiValue(entry, metric)).filter((value): value is number => value != null);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function entriesInWindow(entries: KpiEntry[], today: string, days: number): KpiEntry[] {
  const from = shiftDate(today, 1 - days);
  return entries.filter((entry) => entry.date >= from && entry.date <= today);
}

function shiftDate(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function teamKpiSnapshot(entries: KpiEntry[], today: string, days: 7 | 30): {
  source: "team" | "average";
  csat: number | null;
  fcr: number | null;
  ahtSeconds: number | null;
  count: number;
} {
  const windowed = entriesInWindow(entries, today, days);
  const team = windowed.filter((entry) => entry.employeeId == null);
  const sourceRows = team.length > 0 ? team : windowed;
  return {
    source: team.length > 0 ? "team" : "average",
    csat: averageMetric(sourceRows, "csat"),
    fcr: averageMetric(sourceRows, "fcr"),
    ahtSeconds: averageMetric(sourceRows, "aht"),
    count: sourceRows.length,
  };
}
