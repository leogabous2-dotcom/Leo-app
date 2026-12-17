import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gt, gte, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { absences, employees, events, reminders, shifts, tasks, workAreas } from "../db/schema.js";
import { dayRange, localDate } from "../lib/time.js";
import { absenceOut, eventOut, reminderOut, shiftOut, taskOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { TodayQuery } from "../schemas.js";
import { loadChecklists } from "./checklists.js";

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
    const handoverSummary = {
      date, understaffedAreas, absences: handoverAbsences, openEscalations, text: lines.join("\n"),
    };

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
    };
  });
};
