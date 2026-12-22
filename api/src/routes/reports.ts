import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gte, isNull, lt, lte, or } from "drizzle-orm";
import { absences, coachingSessions, employees, incidents, kpiEntries, notes, reminders, teamPulses } from "../db/schema.js";
import { addDays, dayRange } from "../lib/time.js";
import { isoWeekOf, mondayOf, currentMonday } from "../lib/week.js";
import { oneOnOneStatus } from "../lib/followups.js";
import { parse } from "../app.js";
import { WeeklyReportQuery } from "../schemas.js";
import { trendsForWeek } from "./contact-trends.js";

const KIND_SV: Record<string, string> = { sick: "Sjuk", vab: "VAB", vacation: "Semester", leave: "Ledig", late: "Sen ankomst", other: "Övrigt" };
const MONTHS = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const dm = (d: string) => String(+d.slice(8, 10)) + " " + MONTHS[+d.slice(5, 7) - 1];
const round = (v: number | null, dp = 2) => (v == null ? null : Math.round(v * 10 ** dp) / 10 ** dp);
const num = (v: number) => String(Math.round(v)).replace(".", ",");
const arrow = (d: number | null) => (d == null || Math.round(d) === 0 ? "" : d > 0 ? " (↑" + num(d) + ")" : " (↓" + num(-d) + ")");
const aht = (s: number) => Math.floor(s / 60) + ":" + String(Math.round(s % 60)).padStart(2, "0");
function duration(min: number) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? h + " h" + (m ? " " + m + " min" : "") : m + " min";
}

export const reportRoutes: FastifyPluginAsync = async (app) => {
  app.get("/reports/weekly", async (req) => {
    const q = parse(WeeklyReportQuery, req.query);
    const any = q.weekStart ?? q.date;
    const weekStart = any ? mondayOf(any) : currentMonday();
    const weekEnd = addDays(weekStart, 6);
    const prevStart = addDays(weekStart, -7), prevEnd = addDays(weekStart, -1);
    const { start } = dayRange(weekStart);
    const end = dayRange(weekEnd).end;
    const owner = req.ownerId;
    const db = app.db;
    const inWeek = (col: any) => and(gte(col, start), lt(col, end));

    const [abs, escOpened, escOpen, fuDone, fuOpen, fuOverdue, ooRem, ooNotes, emps, coach, kCur, kPrev, inc, pulses] = await Promise.all([
      db.select().from(absences).where(and(eq(absences.ownerId, owner), lte(absences.startsOn, weekEnd), gte(absences.endsOn, weekStart))),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.tag, "escalation"), inWeek(reminders.createdAt))),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.tag, "escalation"), eq(reminders.done, false), lt(reminders.createdAt, end))),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.done, true), inWeek(reminders.completedAt))),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.done, false), lt(reminders.createdAt, end))),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.done, false), lt(reminders.remindAt, end), lt(reminders.createdAt, end))),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner), eq(reminders.tag, "one_on_one"), eq(reminders.done, true), inWeek(reminders.completedAt))),
      db.select().from(notes).where(and(eq(notes.ownerId, owner), eq(notes.tag, "one_on_one"), inWeek(notes.createdAt))),
      db.select().from(employees).where(and(eq(employees.ownerId, owner), eq(employees.active, true))).orderBy(asc(employees.name)),
      db.select({ c: coachingSessions }).from(coachingSessions).innerJoin(employees, eq(employees.id, coachingSessions.employeeId))
        .where(and(eq(employees.ownerId, owner), gte(coachingSessions.sessionDate, weekStart), lte(coachingSessions.sessionDate, weekEnd))),
      db.select().from(kpiEntries).where(and(eq(kpiEntries.ownerId, owner), gte(kpiEntries.entryDate, weekStart), lte(kpiEntries.entryDate, weekEnd))),
      db.select().from(kpiEntries).where(and(eq(kpiEntries.ownerId, owner), gte(kpiEntries.entryDate, prevStart), lte(kpiEntries.entryDate, prevEnd))),
      db.select().from(incidents).where(and(eq(incidents.ownerId, owner), lt(incidents.startedAt, end),
        or(isNull(incidents.resolvedAt), gte(incidents.resolvedAt, start)))).orderBy(asc(incidents.startedAt)),
      db.select().from(teamPulses).where(and(eq(teamPulses.ownerId, owner), gte(teamPulses.date, weekStart), lte(teamPulses.date, weekEnd))),
    ]);

    const byKind: Record<string, number> = {};
    for (const a of abs) byKind[a.kind] = (byKind[a.kind] ?? 0) + 1;

    // 1:1s: completed one_on_one follow-ups + one_on_one notes that week.
    const oneOnOnesCompleted = ooRem.length + ooNotes.length;
    const waiting = emps.filter((e) => oneOnOneStatus(e, weekEnd).oneOnOneOverdue).map((e) => ({ employeeId: e.id, employeeName: e.name }));

    const avg = (rows: typeof kCur, key: "csat" | "fcrPercent" | "ahtSeconds") => {
      const vals = rows.map((r) => r[key]).filter((v): v is number => v != null);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    };
    const metric = (key: "csat" | "fcrPercent" | "ahtSeconds") => {
      const c = avg(kCur, key), p = avg(kPrev, key);
      return { current: round(c), previous: round(p), delta: c == null || p == null ? null : round(c - p) };
    };
    const kpis = { csat: metric("csat"), fcrPercent: metric("fcrPercent"), ahtSeconds: metric("ahtSeconds") };

    const now = new Date();
    const incidentsOut = inc.map((i) => ({
      id: i.id, title: i.title, startedAt: i.startedAt.toISOString(), resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
      durationMinutes: Math.max(0, Math.round(((i.resolvedAt ?? now).getTime() - i.startedAt.getTime()) / 60_000)),
    }));

    const contactTrends = (await trendsForWeek(db, owner, weekStart, true)).filter((t: any) => t.count > 0)
      .sort((a: any, b: any) => b.count - a.count || a.label.localeCompare(b.label, "sv")).slice(0, 3)
      .map((t: any) => ({ id: t.id, label: t.label, count: t.count }));

    const teamPulse = { calm: 0, normal: 0, busy: 0 };
    for (const p of pulses) teamPulse[p.mood]++;

    const { isoWeek, isoYear } = isoWeekOf(weekStart);
    const lines: string[] = ["Veckorapport v. " + isoWeek + " (" + dm(weekStart) + "–" + dm(weekEnd) + ")"];
    if (abs.length) {
      const parts = Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => (KIND_SV[k] ?? k) + " " + n);
      lines.push("Frånvaro: " + abs.length + " tillfällen (" + parts.join(", ") + ")");
    }
    if (escOpened.length || escOpen.length) lines.push("Eskaleringar: " + escOpened.length + " öppnade, " + escOpen.length + " öppna");
    if (fuDone.length || fuOpen.length) lines.push("Uppföljningar: " + fuDone.length + " klara, " + fuOpen.length + " öppna, " + fuOverdue.length + " försenad");
    if (oneOnOnesCompleted || waiting.length) {
      lines.push("1:1: " + oneOnOnesCompleted + " genomförda" + (waiting.length ? ", " + waiting.map((w) => w.employeeName).join(", ") + " väntar på 1:1" : ""));
    }
    const kp: string[] = [];
    if (kpis.csat.current != null) kp.push("CSAT " + num(kpis.csat.current) + " %" + arrow(kpis.csat.delta));
    if (kpis.fcrPercent.current != null) kp.push("FCR " + num(kpis.fcrPercent.current) + " %" + arrow(kpis.fcrPercent.delta));
    if (kpis.ahtSeconds.current != null) kp.push("AHT " + aht(kpis.ahtSeconds.current));
    if (kp.length) lines.push("KPI: " + kp.join(", "));
    if (incidentsOut.length) {
      lines.push("Driftstörningar: " + incidentsOut.length + " (" + incidentsOut.map((i) => i.title + ", " + duration(i.durationMinutes)).join("; ") + ")");
    }
    if (contactTrends.length) lines.push("Kundtrender: " + contactTrends.map((t) => t.label + " " + t.count).join(", "));
    if (pulses.length) lines.push("Team-puls: Lugnt " + teamPulse.calm + " · Normalt " + teamPulse.normal + " · Hektiskt " + teamPulse.busy);

    return {
      weekStart, weekEnd, isoWeek, isoYear,
      absences: { total: abs.length, byKind },
      escalations: { opened: escOpened.length, open: escOpen.length },
      followUps: { completed: fuDone.length, open: fuOpen.length, overdue: fuOverdue.length },
      oneOnOnes: { completed: oneOnOnesCompleted, waiting },
      coachingSessions: coach.length,
      kpis,
      incidents: incidentsOut,
      contactTrends,
      teamPulse,
      summaryText: lines.join("\n"),
    };
  });
};
