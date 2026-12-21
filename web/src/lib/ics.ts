import type { Employee, FollowUp, Shift, WorkArea } from "../api/types";
import { addDays, localDate, mondayOf, stockholmToday } from "./time";

const CRLF = "\r\n";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n/g, "\\n")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\n");
}

/** Fold a content line at 75 octets, RFC 5545 §3.1. Continuation lines start with a space. */
export function foldIcsLine(line: string): string {
  const bytes = encoder.encode(line);
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let offset = 0;
  let first = true;
  while (offset < bytes.length) {
    const limit = first ? 75 : 74;
    let end = Math.min(offset + limit, bytes.length);
    while (end > offset && end < bytes.length && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
    if (end === offset) end = Math.min(offset + limit, bytes.length);
    const chunk = decoder.decode(bytes.slice(offset, end));
    parts.push(first ? chunk : ` ${chunk}`);
    first = false;
    offset = end;
  }
  return parts.join(CRLF);
}

function utcStamp(at: Date): string {
  return at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function dateStamp(date: string): string {
  return date.replace(/-/g, "");
}

function foldAll(lines: string[]): string {
  return `${lines.map(foldIcsLine).join(CRLF)}${CRLF}`;
}

function alarm(description: string): string[] {
  return [
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(description)}`,
    "TRIGGER:-PT15M",
    "END:VALARM",
  ];
}

export type IcsEvent = {
  uid: string;
  summary: string;
  description: string;
  allDay: boolean;
  start: string;
  end: string;
};

export function followUpEvent(item: FollowUp, employees: Employee[] = [], areas: WorkArea[] = []): IcsEvent {
  const agent = employees.find((row) => row.id === item.employeeId);
  const area = areas.find((row) => row.id === item.workAreaId);
  const bits = [
    item.caseId ? `Ärende-ID: ${item.caseId}` : null,
    agent ? `Agent: ${agent.name}` : null,
    area ? `Område: ${area.name}` : null,
  ].filter((part): part is string => Boolean(part));
  const startDate = localDate(new Date(item.remindAt));
  if (item.allDay) {
    return {
      uid: `${item.id}@leo-app`,
      summary: item.title,
      description: bits.join("\n"),
      allDay: true,
      start: startDate,
      end: addDays(startDate, 1),
    };
  }
  const start = new Date(item.remindAt);
  const end = new Date(start.getTime() + 30 * 60_000);
  return {
    uid: `${item.id}@leo-app`,
    summary: item.title,
    description: bits.join("\n"),
    allDay: false,
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

export function shiftEvent(shift: Shift, employees: Employee[] = [], areas: WorkArea[] = []): IcsEvent {
  const agent = employees.find((row) => row.id === shift.employeeId);
  const area = areas.find((row) => row.id === shift.workAreaId);
  const summary = [agent?.name ?? "Pass", area?.name].filter(Boolean).join(" · ");
  const bits = [shift.note, area ? `Område: ${area.name}` : null].filter((part): part is string => Boolean(part));
  return {
    uid: `${shift.id}@leo-app`,
    summary,
    description: bits.join("\n"),
    allDay: false,
    start: shift.startsAt,
    end: shift.endsAt,
  };
}

function eventLines(event: IcsEvent, stamp: string): string[] {
  const lines = [
    "BEGIN:VEVENT",
    `UID:${event.uid}`,
    `DTSTAMP:${stamp}`,
    `SUMMARY:${escapeIcsText(event.summary)}`,
  ];
  if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
  if (event.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${dateStamp(event.start)}`);
    lines.push(`DTEND;VALUE=DATE:${dateStamp(event.end)}`);
  } else {
    lines.push(`DTSTART:${utcStamp(new Date(event.start))}`);
    lines.push(`DTEND:${utcStamp(new Date(event.end))}`);
  }
  lines.push(...alarm(event.summary), "END:VEVENT");
  return lines;
}

export function buildIcs(events: IcsEvent[], now = new Date()): string {
  const stamp = utcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Leo//CS Team Leader//SV",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...events.flatMap((event) => eventLines(event, stamp)),
    "END:VCALENDAR",
  ];
  return foldAll(lines);
}

export function followUpIcs(item: FollowUp, employees: Employee[] = [], areas: WorkArea[] = [], now = new Date()): string {
  return buildIcs([followUpEvent(item, employees, areas)], now);
}

export function weekCalendarIcs(
  followUps: FollowUp[],
  shifts: Shift[],
  employees: Employee[] = [],
  areas: WorkArea[] = [],
  today = stockholmToday(),
  now = new Date(),
): string {
  const monday = mondayOf(today);
  const sunday = addDays(monday, 6);
  const open = followUps.filter((item) => !item.done);
  const weekShifts = shifts.filter((shift) => {
    const day = localDate(new Date(shift.startsAt));
    return day >= monday && day <= sunday;
  });
  return buildIcs([
    ...open.map((item) => followUpEvent(item, employees, areas)),
    ...weekShifts.map((shift) => shiftEvent(shift, employees, areas)),
  ], now);
}

export function downloadIcs(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
