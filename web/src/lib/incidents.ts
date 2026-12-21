import type { Incident, WorkArea } from "../api/types";
import { formatHm, localDate } from "./time";

export function isIncidentActive(incident: Pick<Incident, "resolvedAt">): boolean {
  return incident.resolvedAt == null;
}

export function activeIncidents(rows: Incident[]): Incident[] {
  return rows
    .filter(isIncidentActive)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
}

export function resolvedIncidents(rows: Incident[]): Incident[] {
  return rows
    .filter((row) => row.resolvedAt != null)
    .sort((a, b) => (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? "") || b.startedAt.localeCompare(a.startedAt));
}

export function incidentsResolvedOn(rows: Incident[], date: string): Incident[] {
  return resolvedIncidents(rows).filter((row) => row.resolvedAt && localDate(new Date(row.resolvedAt)) === date);
}

export function incidentDurationMs(incident: Pick<Incident, "startedAt" | "resolvedAt">, now = new Date()): number {
  const end = incident.resolvedAt ? new Date(incident.resolvedAt).getTime() : now.getTime();
  return Math.max(0, end - new Date(incident.startedAt).getTime());
}

export function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours <= 0) return `${minutes} min`;
  return `${hours} h ${minutes} min`;
}

export function formatElapsed(startedAt: string, now = new Date()): string {
  return formatDuration(Math.max(0, now.getTime() - new Date(startedAt).getTime()));
}

export function areaNames(ids: string[], areas: WorkArea[]): string[] {
  const byId = new Map(areas.map((area) => [area.id, area.name]));
  return ids.map((id) => byId.get(id)).filter((name): name is string => Boolean(name));
}

export function incidentTeamUpdate(incident: Incident, areas: WorkArea[]): string {
  const names = areaNames(incident.workAreaIds, areas);
  const påverkar = names.length ? names.join(", ") : "inga områden";
  const workaround = incident.workaround.trim() || "—";
  const ticket = incident.ticketId ? ` Ärende #${incident.ticketId}.` : "";
  return `Driftstörning: ${incident.title}. Start ${formatHm(incident.startedAt)}. Påverkar: ${påverkar}. Tillfällig lösning: ${workaround}.${ticket}`;
}

export function incidentHandoverLine(incident: Incident, areas: WorkArea[]): string {
  const names = areaNames(incident.workAreaIds, areas);
  const bits = [
    isIncidentActive(incident) ? "Pågående" : `Avslutad ${formatHm(incident.resolvedAt!)}`,
    incident.title,
    `Start ${formatHm(incident.startedAt)}`,
  ];
  if (names.length) bits.push(names.join(", "));
  if (incident.workaround.trim()) bits.push(`Tillfällig lösning: ${incident.workaround.trim()}`);
  if (incident.ticketId) bits.push(`Ärende #${incident.ticketId}`);
  return `- ${bits.join(" · ")}`;
}

export function handoverIncidentLines(incidents: Incident[], areas: WorkArea[], date: string): string[] {
  const active = activeIncidents(incidents);
  const resolvedToday = incidentsResolvedOn(incidents, date);
  if (!active.length && !resolvedToday.length) return [];
  return ["Driftstörningar", ...active.map((row) => incidentHandoverLine(row, areas)), ...resolvedToday.map((row) => incidentHandoverLine(row, areas))];
}

export function resolvedWithinDays(incident: Incident, today: string, days: number): boolean {
  if (!incident.resolvedAt) return false;
  const resolved = localDate(new Date(incident.resolvedAt));
  const start = new Date(`${today}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - days);
  const from = start.toISOString().slice(0, 10);
  return resolved >= from && resolved <= today;
}
