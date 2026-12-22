import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gt, gte, inArray, lt } from "drizzle-orm";
import { employees, reminders, shifts } from "../db/schema.js";
import { unprocessable } from "../lib/errors.js";
import { addDays, dayRange, localDate } from "../lib/time.js";
import { buildCalendar, icsDate, icsEscape, icsUtc } from "../lib/ics.js";
import { parse } from "../app.js";
import { CalendarExportQuery } from "../schemas.js";

const KINDS = ["reminders", "shifts", "birthdays"] as const;
type Kind = (typeof KINDS)[number];

/** Local Stockholm wall-clock time, used with TZID=Europe/Stockholm. */
const localFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Stockholm", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
function icsLocal(d: Date) {
  const p = Object.fromEntries(localFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}T${p.hour === "24" ? "00" : p.hour}${p.minute}${p.second}`;
}

const VTIMEZONE = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Stockholm",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

/**
 * .ics export (RFC 5545). include = comma-separated reminders (default), shifts, birthdays.
 * from/to are Stockholm dates (inclusive) filtering reminders by remindAt, shifts by overlap and
 * birthdays/anniversaries by occurrence. Without from/to all reminders/shifts are exported and
 * birthdays cover the next 365 days from today.
 */
export const calendarRoutes: FastifyPluginAsync = async (app) => {
  app.get("/calendar/export.ics", async (req, reply) => {
    const q = parse(CalendarExportQuery, req.query);
    const include: Kind[] = q.include === undefined || q.include.trim() === ""
      ? ["reminders"]
      : [...new Set(q.include.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))] as Kind[];
    const bad = include.filter((k) => !KINDS.includes(k));
    if (bad.length || !include.length) {
      throw unprocessable("Ogiltigt include-värde", { include: "Tillåtna värden: reminders, shifts, birthdays" });
    }
    if (q.from && q.to && q.from > q.to) throw unprocessable("Ogiltigt intervall", { to: "to måste vara samma dag som eller efter from" });

    const owner = req.ownerId;
    const db = app.db;
    const today = localDate(new Date());
    const stamp = "DTSTAMP:" + icsUtc(new Date());
    const lines: string[] = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Leo App//Teamledarassistent//SV", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
      "X-WR-CALNAME:Leo's App", "X-WR-TIMEZONE:Europe/Stockholm",
    ];
    if (include.includes("shifts")) lines.push(...VTIMEZONE);

    const names = new Map<string, string>();
    const emps = await db.select().from(employees).where(eq(employees.ownerId, owner));
    for (const e of emps) names.set(e.id, e.name);

    if (include.includes("reminders")) {
      const conds = [eq(reminders.ownerId, owner)];
      if (q.from) conds.push(gte(reminders.remindAt, dayRange(q.from).start));
      if (q.to) conds.push(lt(reminders.remindAt, dayRange(q.to).end));
      const rows = await db.select().from(reminders).where(and(...conds)).orderBy(asc(reminders.remindAt), asc(reminders.id));
      for (const r of rows) {
        const desc = [r.note, r.caseId ? "Ärende: " + r.caseId : null, r.employeeId ? "Medarbetare: " + (names.get(r.employeeId) ?? "") : null]
          .filter(Boolean).join("\n");
        lines.push(
          "BEGIN:VEVENT", `UID:reminder-${r.id}@leo-app`, stamp,
          "DTSTART:" + icsUtc(r.remindAt), "DTEND:" + icsUtc(new Date(r.remindAt.getTime() + 15 * 60_000)),
          "SUMMARY:" + icsEscape((r.done ? "✓ " : "") + "Uppföljning: " + r.title),
          ...(desc ? ["DESCRIPTION:" + icsEscape(desc)] : []),
          "CATEGORIES:" + icsEscape(r.tag),
          "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsEscape(r.title), "TRIGGER:PT0M", "END:VALARM",
          "END:VEVENT",
        );
      }
    }

    if (include.includes("shifts")) {
      const conds = [eq(shifts.ownerId, owner)];
      if (q.from) conds.push(gt(shifts.endsAt, dayRange(q.from).start));
      if (q.to) conds.push(lt(shifts.startsAt, dayRange(q.to).end));
      const rows = await db.select().from(shifts).where(and(...conds)).orderBy(asc(shifts.startsAt), asc(shifts.id));
      const areaIds = [...new Set(rows.map((s) => s.workAreaId).filter((x): x is string => !!x))];
      const areaNames = new Map<string, string>();
      if (areaIds.length) {
        const { workAreas } = await import("../db/schema.js");
        for (const w of await db.select().from(workAreas).where(inArray(workAreas.id, areaIds))) areaNames.set(w.id, w.name);
      }
      for (const s of rows) {
        const who = names.get(s.employeeId) ?? "Medarbetare";
        const area = s.workAreaId ? areaNames.get(s.workAreaId) : undefined;
        const desc = [s.note, s.location ? "Plats: " + s.location : null].filter(Boolean).join("\n");
        lines.push(
          "BEGIN:VEVENT", `UID:shift-${s.id}@leo-app`, stamp,
          "DTSTART;TZID=Europe/Stockholm:" + icsLocal(s.startsAt), "DTEND;TZID=Europe/Stockholm:" + icsLocal(s.endsAt),
          "SUMMARY:" + icsEscape("Pass: " + who + (area ? " (" + area + ")" : "")),
          ...(desc ? ["DESCRIPTION:" + icsEscape(desc)] : []),
          ...(s.location ? ["LOCATION:" + icsEscape(s.location)] : []),
          "END:VEVENT",
        );
      }
    }

    if (include.includes("birthdays")) {
      const from = q.from ?? today;
      const to = q.to ?? addDays(from, 365);
      for (const e of emps.filter((x) => x.active)) {
        const events: { kind: "birthday" | "anniversary"; monthDay: string; startYear?: number }[] = [];
        if (e.birthday) events.push({ kind: "birthday", monthDay: e.birthday });
        if (e.startDate) events.push({ kind: "anniversary", monthDay: e.startDate.slice(5), startYear: +e.startDate.slice(0, 4) });
        for (const ev of events) {
          // Emit each yearly occurrence inside [from, to].
          for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) {
            const occ = occurrence(y, ev.monthDay);
            if (occ < from || occ > to) continue;
            const years = ev.startYear !== undefined ? y - ev.startYear : 0;
            if (ev.kind === "anniversary" && years < 1) continue;
            const summary = ev.kind === "birthday" ? `Födelsedag: ${e.name}` : `Årsdag: ${e.name} (${years} år)`;
            lines.push(
              "BEGIN:VEVENT", `UID:${ev.kind}-${e.id}-${y}@leo-app`, stamp,
              "DTSTART;VALUE=DATE:" + icsDate(occ), "DTEND;VALUE=DATE:" + icsDate(addDays(occ, 1)),
              "SUMMARY:" + icsEscape(summary), "TRANSP:TRANSPARENT",
              "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsEscape(summary), "TRIGGER:-PT15H", "END:VALARM",
              "END:VEVENT",
            );
          }
        }
      }
    }

    lines.push("END:VCALENDAR");
    return reply
      .header("content-type", "text/calendar; charset=utf-8")
      .header("content-disposition", 'attachment; filename="leo-app.ics"')
      .send(buildCalendar(lines));
  });
};

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
function occurrence(year: number, monthDay: string) {
  if (monthDay === "02-29" && !isLeap(year)) return year + "-02-28";
  return year + "-" + monthDay;
}
