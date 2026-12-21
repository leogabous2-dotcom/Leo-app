import type { TeamPulse, TeamPulseMood } from "../api/types";

export const TEAM_PULSE_MOODS: TeamPulseMood[] = ["calm", "normal", "busy"];

export function isTeamPulseMood(value: unknown): value is TeamPulseMood {
  return value === "calm" || value === "normal" || value === "busy";
}

export function pulseMoodLabel(mood: TeamPulseMood): string {
  if (mood === "calm") return "Lugnt";
  if (mood === "busy") return "Hektiskt";
  return "Normalt";
}

/** Latest pulse for a Stockholm date. Duplicate dates keep the newest updatedAt. */
export function pulseOnDate(rows: TeamPulse[], date: string): TeamPulse | null {
  const matches = rows.filter((row) => row.date === date);
  if (matches.length === 0) return null;
  return matches.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))[0] ?? null;
}

export function upsertPulseList(rows: TeamPulse[], next: TeamPulse): TeamPulse[] {
  return [...rows.filter((row) => row.date !== next.date), next];
}

export function clearPulseOnDate(rows: TeamPulse[], date: string): TeamPulse[] {
  return rows.filter((row) => row.date !== date);
}

export function pulseCounts(rows: TeamPulse[], from: string, to: string): Record<TeamPulseMood, number> {
  const counts: Record<TeamPulseMood, number> = { calm: 0, normal: 0, busy: 0 };
  const latest = new Map<string, TeamPulse>();
  for (const row of rows) {
    if (row.date < from || row.date > to) continue;
    const prev = latest.get(row.date);
    if (!prev || row.updatedAt > prev.updatedAt || (row.updatedAt === prev.updatedAt && row.id > prev.id)) {
      latest.set(row.date, row);
    }
  }
  for (const row of latest.values()) counts[row.mood] += 1;
  return counts;
}
