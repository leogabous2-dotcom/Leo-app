import type { ContactTrend, ContactTrendCount } from "../api/types";
import { addDays, mondayOf } from "./time";

export function weekStartOf(date: string): string {
  return mondayOf(date);
}

export function previousWeekStart(weekStart: string): string {
  return addDays(weekStart, -7);
}

export function countFor(counts: ContactTrendCount[], trendId: string, weekStart: string): number {
  return counts.find((row) => row.trendId === trendId && row.weekStart === weekStart)?.count ?? 0;
}

export function weekTotal(counts: ContactTrendCount[], weekStart: string, trendIds?: Set<string>): number {
  return counts
    .filter((row) => row.weekStart === weekStart && (!trendIds || trendIds.has(row.trendId)))
    .reduce((sum, row) => sum + Math.max(0, row.count), 0);
}

export function weekOverWeekDelta(counts: ContactTrendCount[], weekStart: string, trendIds?: Set<string>): number {
  return weekTotal(counts, weekStart, trendIds) - weekTotal(counts, previousWeekStart(weekStart), trendIds);
}

export function formatWeekDelta(delta: number): string | null {
  if (delta > 0) return `↑${delta} mot förra veckan`;
  if (delta < 0) return `↓${Math.abs(delta)} mot förra veckan`;
  return null;
}

export function activeTrends(rows: ContactTrend[]): ContactTrend[] {
  return rows
    .filter((row) => !row.archived)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, "sv") || a.id.localeCompare(b.id));
}

export function topTrendReasons(
  trends: ContactTrend[],
  counts: ContactTrendCount[],
  weekStart: string,
  limit = 3,
): { label: string; count: number }[] {
  const byId = new Map(trends.map((row) => [row.id, row]));
  return counts
    .filter((row) => row.weekStart === weekStart && row.count > 0 && byId.has(row.trendId))
    .map((row) => ({ label: byId.get(row.trendId)!.label, count: row.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "sv"))
    .slice(0, limit);
}

export function bumpCount(counts: ContactTrendCount[], trendId: string, weekStart: string, delta: number): ContactTrendCount[] {
  const next = counts.slice();
  const index = next.findIndex((row) => row.trendId === trendId && row.weekStart === weekStart);
  const current = index >= 0 ? next[index]!.count : 0;
  const count = Math.max(0, current + delta);
  if (index >= 0) next[index] = { trendId, weekStart, count };
  else next.push({ trendId, weekStart, count });
  return next.filter((row) => row.count > 0 || row.weekStart !== weekStart || row.trendId !== trendId);
}

export function resetWeekCounts(counts: ContactTrendCount[], weekStart: string): ContactTrendCount[] {
  return counts.filter((row) => row.weekStart !== weekStart);
}
