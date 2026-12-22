import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gt, gte, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { absences, employees, events, incidents, reminders, shifts, tasks, workAreas } from "../db/schema.js";
import { desc } from "drizzle-orm";
import { loadBreakDips, loadBreaks } from "./breaks.js";
import { incidentAreasFor, incidentsOut } from "./incidents.js";
import { quickCaptures, teamPulses } from "../db/schema.js";
import { pulseOut } from "./pulses.js";
import { count } from "drizzle-orm";
import { dayRange, localDate } from "../lib/time.js";
import { absenceOut, breakOut, eventOut, reminderOut, shiftOut, taskOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { TodayQuery } from "../schemas.js";
import { loadChecklists } from "./checklists.js";
import { upcomingAnniversaries, upcomingBirthdays } from "../lib/celebrations.js";

const KIND_SV: Record<string, string> = {
  sick: "Sjuk", vab: "VAB", vacation: "Semester", leave: "Ledig", late: "Sen ankomst", other: "Övrigt",
};

const fmtTime = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const fmtDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", weekday: "long", day: "numeric", month: "long" });

export const todayRoutes: FastifyPluginAsync = async (app) => {
  app.get("/today", async (req) => {
    const q = parse(TodayQuery, req.query);
    const date = q.date ?? localDate(new Date());
    const { start, end } = dayRange(date);
    const owner = req.ownerId;
    const db = app.db;

    const [due, overdue, evs, shs, remDue, remOverdue, absToday, escalations, checklistRows] = await Promise.all([
      db.select().from(tasks).where(and(eq(tasks.ownerId, owner), ne(tasks.status, "done"),
        gte(tasks.dueAt, start), lt(tasks.dueAt, end))).orderBy(asc(tasks.dueAt), asc(tasks.createdAt)),
      db.select().from(tasks).where(and(eq(tasks.ownerId, owner), ne(tasks.status, "done"),
        lt(tasks.dueAt, start))).orderBy(asc(tasks.dueAt), asc(tasks.createdAt)),
      // events overlapping the local day; point events (no endsAt) count if they start within it
      db.select().from(events).where(and(eq(events.ownerId, owner), lt(events.startsAt, end),
        or(gt(events.endsAt, start), and(isNull(events.endsAt), gte(events.startsAt, start))))).orderBy(asc(events.startsAt)),
      db.select().from(shifts).where(and(eq(shifts.ownerId, owner), lt(shifts.startsAt, end), gt(shifts.endsAt, start)))
        .orderBy(asc(shifts.startsAt)),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.done, false),
        gte(reminders.remindAt, start), lt(reminders.remindAt, end))).orderBy(asc(reminders.remindAt), asc(reminders.createdAt)),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.done, false),
        lt(reminders.remindAt, start))).orderBy(asc(reminders.remindAt), asc(reminders.createdAt)),
      db.select({
        id: absences.id, employeeId: absences.employeeId, kind: absences.kind, startsOn: absences.startsOn, endsOn: absences.endsOn,
        note: absences.note, createdAt: absences.createdAt, employeeName: employees.name,
      }).from(absences).innerJoin(employees, eq(employees.id, absences.employeeId))
        .where(and(eq(absences.ownerId, owner), lte(absences.startsOn, date), gte(absences.endsOn, date)))
        .orderBy(asc(employees.name), asc(absences.startsOn)),
      // open escalations: undone escalation follow-ups due on or before this day
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.done, false),
        eq(reminders.tag, "escalation"), lt(reminders.remindAt, end))).orderBy(asc(reminders.remindAt), asc(reminders.createdAt)),
      loadChecklists(db, owner, { date }),
    ]);

    // Employees fully absent that day. "late" (sen ankomst) still counts as present.
    const absentIds = new Set(absToday.filter((a) => a.kind !== "late").map((a) => a.employeeId));

    // Staffing per active work area: that day's shifts (same overlap rule as shifts) grouped by area.
    const areas = await db.select().from(workAreas)
      .where(and(eq(workAreas.ownerId, owner), eq(workAreas.archived, false)))
      .orderBy(asc(workAreas.sortOrder), asc(sql`lower(${workAreas.name})`), asc(workAreas.id));
    const names = new Map<string, string>();
    if (shs.length) {
      const emps = await db.select({ id: employees.id, name: employees.name }).from(employees).where(eq(employees.ownerId, owner));
      for (const e of emps) names.set(e.id, e.name);
    }
    const workAreaStaffing = areas.map((w) => {
      const inArea = shs.filter((s) => s.workAreaId === w.id);
      const assignedCount = new Set(inArea.filter((s) => !absentIds.has(s.employeeId)).map((s) => s.employeeId)).size;
      return {
        id: w.id, name: w.name, color: w.color, minStaff: w.minStaff, assignedCount,
        understaffed: assignedCount < w.minStaff,
        shifts: inArea.map((s) => ({
          id: s.id, employeeId: s.employeeId, employeeName: names.get(s.employeeId) ?? "", startsAt: s.startsAt.toISOString(),
          endsAt: s.endsAt.toISOString(), absent: absentIds.has(s.employeeId),
        })),
      };
    });

    const people = await db.select({ id: employees.id, name: employees.name, birthday: employees.birthday, startDate: employees.startDate })
      .from(employees).where(and(eq(employees.ownerId, owner), eq(employees.active, true)));
    const birthdays = upcomingBirthdays(date, people, 14);
    const anniversaries = upcomingAnniversaries(date, people, 14);

    // Drop 3A: active incidents, open VIP follow-ups, breaks and break dips.
    const [activeInc, resolvedToday, vipRows, dayBreaks] = await Promise.all([
      db.select().from(incidents).where(and(eq(incidents.ownerId, owner), isNull(incidents.resolvedAt))).orderBy(desc(incidents.startedAt)),
      db.select().from(incidents).where(and(eq(incidents.ownerId, owner), gte(incidents.resolvedAt, start), lt(incidents.resolvedAt, end))).orderBy(asc(incidents.startedAt)),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.done, false), eq(reminders.vip, true)))
        .orderBy(asc(reminders.remindAt), asc(reminders.createdAt)),
      loadBreaks(db, owner, date),
    ]);
    const activeIncidents = await incidentsOut(db, activeInc);
    const handoverIncidents = await incidentsOut(db, [...activeInc, ...resolvedToday.filter((r) => r.resolvedAt != null)]);
    const vipReminders = vipRows.map(reminderOut);
    const breakDips = await loadBreakDips(db, owner, date, dayBreaks);
    const incAreas = await incidentAreasFor(db, handoverIncidents.map((i) => i.id));

    const absencesToday = absToday.map(absenceOut);
    const understaffedAreas = workAreaStaffing.filter((w) => w.understaffed).map((w) => w.name);
    const handoverAbsences = absToday.map((a) => ({ employeeName: a.employeeName, kind: a.kind }));
    const openEscalations = escalations.map((r) => ({ id: r.id, title: r.title, caseId: r.caseId ?? null, remindAt: r.remindAt.toISOString() }));

    const lines: string[] = ["Skiftöverlämning " + fmtDay.format(start)];
    lines.push("", "Underbemannade områden: " + (understaffedAreas.length ? understaffedAreas.join(", ") : "inga"));
    lines.push("", "Frånvaro:");
    if (absToday.length) for (const a of absToday) lines.push("- " + a.employeeName + " (" + (KIND_SV[a.kind] ?? a.kind) + ")");
    else lines.push("- ingen");
    lines.push("", "Öppna eskaleringar:");
    if (escalations.length) {
      for (const r of escalations) {
        lines.push("- " + (r.caseId ? r.caseId + ": " : "") + r.title + " (" + fmtTime.format(r.remindAt) + ")");
      }
    } else lines.push("- inga");
    if (handoverIncidents.length) {
      lines.push("", "Driftstörningar:");
      for (const i of handoverIncidents) {
        const names = (incAreas.get(i.id) ?? []).map((a) => a.name);
        let line = "- " + i.title + " (Start " + fmtTime.format(new Date(i.startedAt));
        if (names.length) line += ", " + names.join(", ");
        if (i.workaround) line += ", tillfällig lösning: " + i.workaround;
        if (i.ticketId) line += ", Ärende #" + i.ticketId;
        line += ")";
        if (i.resolvedAt) line += " Avslutad " + fmtTime.format(new Date(i.resolvedAt));
        lines.push(line);
      }
    }
    if (vipRows.length) {
      lines.push("", "VIP-ärenden:");
      for (const r of vipRows) lines.push("- " + (r.caseId ? r.caseId + ": " : "") + r.title + " (" + fmtTime.format(r.remindAt) + ")");
    }
    const handoverSummary = {
      date, understaffedAreas, absences: handoverAbsences, openEscalations,
      incidents: handoverIncidents,
      vipCases: vipRows.map((r) => ({ id: r.id, title: r.title, caseId: r.caseId ?? null, remindAt: r.remindAt.toISOString() })),
      text: lines.join("\n"),
    };

    const [[inboxRow], [pulseRow]] = await Promise.all([
      db.select({ n: count() }).from(quickCaptures).where(and(eq(quickCaptures.ownerId, owner), eq(quickCaptures.status, "inbox"))),
      db.select().from(teamPulses).where(and(eq(teamPulses.ownerId, owner), eq(teamPulses.date, date))),
    ]);
    const inbox = Number(inboxRow?.n ?? 0);
    const pulse = pulseRow ? pulseOut(pulseRow) : null;

    return {
      date,
      remindersDue: remDue.map(reminderOut),
      overdueReminders: remOverdue.map(reminderOut),
      tasksDue: due.map(taskOut),
      overdueTasks: overdue.map(taskOut),
      events: evs.map(eventOut),
      shifts: shs.map(shiftOut),
      workAreaStaffing,
      absencesToday,
      checklists: checklistRows,
      handoverSummary,
      inboxCount: inbox,
      teamPulseToday: pulse,
      upcomingBirthdays: birthdays,
      upcomingAnniversaries: anniversaries,
      activeIncidents,
      vipReminders,
      breaks: dayBreaks.map(breakOut),
      breakDips,
    };
  });
};
