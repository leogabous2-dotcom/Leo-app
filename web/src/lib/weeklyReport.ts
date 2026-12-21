import type {
  Absence, AbsenceKind, CoachingEntry, ContactTrend, ContactTrendCount, Employee, FollowUp, Incident, KpiEntry, TeamPulse,
} from "../api/types";
import { topTrendReasons } from "./contactTrends";
import { formatDuration, incidentDurationMs } from "./incidents";
import { averageMetric, formatAht } from "./kpi";
import { isFollowUpOverdue } from "./service";
import { pulseCounts } from "./teamPulse";
import { addDays, formatWeekRange, isoWeek, localDate, stockholmDateTime } from "./time";

export type WeeklyReportInput = {
  monday: string;
  absences: Absence[];
  followUps: FollowUp[];
  employees: Employee[];
  coaching: CoachingEntry[];
  kpiEntries: KpiEntry[];
  incidents: Incident[];
  contactTrends: ContactTrend[];
  contactTrendCounts: ContactTrendCount[];
  teamPulses: TeamPulse[];
  now?: Date;
};

const ABSENCE_ORDER: { kind: AbsenceKind; label: string }[] = [
  { kind: "sick", label: "Sjuk" },
  { kind: "vab", label: "VAB" },
  { kind: "vacation", label: "Semester" },
  { kind: "leave", label: "Ledig" },
  { kind: "late", label: "Sen" },
  { kind: "other", label: "Övrigt" },
];

function inWeek(date: string, monday: string): boolean {
  return date >= monday && date <= addDays(monday, 6);
}

function instantDate(value: string): string {
  return value.length === 10 ? value : localDate(new Date(value));
}

function weekEndInstant(monday: string): Date {
  return stockholmDateTime(addDays(monday, 7), "00:00");
}

function kpiForWeek(entries: KpiEntry[], monday: string): { csat: number | null; fcr: number | null; ahtSeconds: number | null } {
  const sunday = addDays(monday, 6);
  const windowed = entries.filter((entry) => entry.date >= monday && entry.date <= sunday);
  const team = windowed.filter((entry) => entry.employeeId == null);
  const source = team.length > 0 ? team : windowed;
  return {
    csat: averageMetric(source, "csat"),
    fcr: averageMetric(source, "fcr"),
    ahtSeconds: averageMetric(source, "aht"),
  };
}

function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(".", ",");
}

function formatKpiDelta(current: number, previous: number | null, asPercent: boolean): string {
  if (previous == null) return "";
  const delta = current - previous;
  if (delta === 0) return "";
  const arrow = delta > 0 ? "↑" : "↓";
  const magnitude = asPercent ? formatPercent(Math.abs(delta)) : formatAht(Math.abs(delta));
  return ` (${arrow}${magnitude})`;
}

function oneOnOneDone(input: WeeklyReportInput): number {
  const fromCoaching = input.coaching.filter((row) => row.kind === "one_on_one" && inWeek(instantDate(row.occurredAt), input.monday));
  const coachingKeys = new Set(fromCoaching.map((row) => `${row.employeeId}:${instantDate(row.occurredAt)}`));
  const fromFollowUps = input.followUps.filter((row) => {
    if (row.tag !== "one_on_one" || !row.done || !row.completedAt) return false;
    if (!inWeek(instantDate(row.completedAt), input.monday)) return false;
    if (row.employeeId && coachingKeys.has(`${row.employeeId}:${instantDate(row.completedAt)}`)) return false;
    return true;
  });
  return fromCoaching.length + fromFollowUps.length;
}

function incidentsInWeek(incidents: Incident[], monday: string): Incident[] {
  const sunday = addDays(monday, 6);
  const weekStart = stockholmDateTime(monday, "00:00").getTime();
  const weekEnd = weekEndInstant(monday).getTime();
  return incidents.filter((row) => {
    const start = new Date(row.startedAt).getTime();
    const end = row.resolvedAt ? new Date(row.resolvedAt).getTime() : weekEnd;
    return start < weekEnd && end >= weekStart && instantDate(row.startedAt) <= sunday;
  }).sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

export function compileWeeklyReport(input: WeeklyReportInput): string {
  const monday = input.monday;
  const sunday = addDays(monday, 6);
  const now = input.now ?? new Date();
  const asOf = now.getTime() < weekEndInstant(monday).getTime() ? now : new Date(weekEndInstant(monday).getTime() - 1);
  const asOfDate = localDate(asOf);
  const lines: string[] = [`Veckorapport v. ${isoWeek(monday)} (${formatWeekRange(monday)})`];

  const weekAbsences = input.absences.filter((row) => row.startsOn <= sunday && row.endsOn >= monday);
  if (weekAbsences.length) {
    const parts = ABSENCE_ORDER
      .map(({ kind, label }) => {
        const n = weekAbsences.filter((row) => row.kind === kind).length;
        return n > 0 ? `${label} ${n}` : null;
      })
      .filter((part): part is string => Boolean(part));
    lines.push(`Frånvaro: ${weekAbsences.length} tillfällen (${parts.join(", ")})`);
  }

  const escalations = input.followUps.filter((row) => row.tag === "escalation");
  const opened = escalations.filter((row) => inWeek(instantDate(row.createdAt), monday)).length;
  const openEscalations = escalations.filter((row) => !row.done && instantDate(row.createdAt) <= sunday).length;
  if (opened > 0 || openEscalations > 0) {
    lines.push(`Eskaleringar: ${opened} öppnade, ${openEscalations} öppna`);
  }

  const doneFollowUps = input.followUps.filter((row) => row.done && row.completedAt && inWeek(instantDate(row.completedAt), monday)).length;
  const openFollowUps = input.followUps.filter((row) => !row.done && instantDate(row.createdAt) <= sunday).length;
  const overdueFollowUps = input.followUps.filter((row) => isFollowUpOverdue(row, asOfDate, asOf) && instantDate(row.createdAt) <= sunday).length;
  if (doneFollowUps > 0 || openFollowUps > 0 || overdueFollowUps > 0) {
    lines.push(`Uppföljningar: ${doneFollowUps} klara, ${openFollowUps} öppna, ${overdueFollowUps} försenade`);
  }

  const doneOneOnOnes = oneOnOneDone(input);
  const waiting = input.employees.filter((row) => row.active && row.oneOnOneOverdue).map((row) => row.name);
  if (doneOneOnOnes > 0 || waiting.length > 0) {
    const wait = waiting.length ? `, ${waiting.join(", ")} väntar på 1:1` : "";
    lines.push(`1:1: ${doneOneOnOnes} genomförda${wait}`);
  }

  const kpi = kpiForWeek(input.kpiEntries, monday);
  const prev = kpiForWeek(input.kpiEntries, addDays(monday, -7));
  const kpiParts: string[] = [];
  if (kpi.csat != null) kpiParts.push(`CSAT ${formatPercent(kpi.csat)} %${formatKpiDelta(kpi.csat, prev.csat, true)}`);
  if (kpi.fcr != null) kpiParts.push(`FCR ${formatPercent(kpi.fcr)} %${formatKpiDelta(kpi.fcr, prev.fcr, true)}`);
  if (kpi.ahtSeconds != null) kpiParts.push(`AHT ${formatAht(kpi.ahtSeconds)}`);
  if (kpiParts.length) lines.push(`KPI: ${kpiParts.join(", ")}`);

  const weekIncidents = incidentsInWeek(input.incidents, monday);
  if (weekIncidents.length) {
    const detail = weekIncidents.map((row) => `${row.title} ${formatDuration(incidentDurationMs(row, asOf))}`).join(", ");
    lines.push(`Driftstörningar: ${weekIncidents.length} (${detail})`);
  }

  const top = topTrendReasons(input.contactTrends, input.contactTrendCounts, monday, 3);
  if (top.length) {
    lines.push(`Kundtrender: ${top.map((row) => `${row.label} ${row.count}`).join(", ")}`);
  }

  const pulses = pulseCounts(input.teamPulses, monday, sunday);
  if (pulses.calm + pulses.normal + pulses.busy > 0) {
    lines.push(`Team-puls: Lugnt ${pulses.calm} · Normalt ${pulses.normal} · Hektiskt ${pulses.busy}`);
  }

  return lines.join("\n");
}
