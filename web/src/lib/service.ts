import type {
  Absence, AreaCoverage, ChecklistDay, ChecklistState, ChecklistTemplateId, Employee, FollowUp, FollowUpRepeat,
  Incident, Shift, Task, WorkArea,
} from "../api/types";
import { handoverIncidentLines } from "./incidents";
import { compareTasks } from "./tasks";
import { addDays, formatDay, formatHm, localDate, stockholmDateTime, stockholmToday } from "./time";

export const SEEDED_AREAS = ["Telefon", "Chatt", "Mejl", "Eskaleringar", "Backoffice"] as const;

export const CHECKLISTS: {
  id: ChecklistTemplateId;
  title: string;
  items: { id: string; label: string }[];
}[] = [
  {
    id: "morning",
    title: "Morgonmöte",
    items: [
      { id: "morning-staff", label: "Gå igenom bemanning och frånvaro" },
      { id: "morning-escalations", label: "Lyft öppna eskaleringar" },
      { id: "morning-queues", label: "Kolla köer och väntetider" },
      { id: "morning-focus", label: "Sätt dagens fokus" },
      { id: "morning-owners", label: "Fördela ansvar för dagen" },
    ],
  },
  {
    id: "handover",
    title: "Skiftöverlämning",
    items: [
      { id: "handover-escalations", label: "Lämna över öppna eskaleringar" },
      { id: "handover-cases", label: "Notera pågående ärenden" },
      { id: "handover-absence", label: "Kolla frånvaro imorgon" },
      { id: "handover-areas", label: "Uppdatera arbetsområden och köer" },
      { id: "handover-followups", label: "Bekräfta uppföljningar" },
    ],
  },
];

const ITEM_IDS = new Set(CHECKLISTS.flatMap((tpl) => tpl.items.map((item) => item.id)));

export function emptyChecklist(): ChecklistState {
  return { enabled: { morning: true, handover: true }, ticks: {} };
}

export function isChecklistItem(id: string): boolean {
  return ITEM_IDS.has(id);
}

export function checklistDay(state: ChecklistState, date: string): ChecklistDay {
  const done = new Set(state.ticks[date] ?? []);
  return {
    date,
    templates: CHECKLISTS.map((tpl) => ({
      id: tpl.id,
      title: tpl.title,
      enabled: state.enabled[tpl.id] !== false,
      items: tpl.items.map((item) => ({ id: item.id, label: item.label, done: done.has(item.id) })),
    })),
  };
}

export function withTick(state: ChecklistState, date: string, itemId: string, done: boolean): ChecklistState {
  const next = new Set(state.ticks[date] ?? []);
  if (done) next.add(itemId);
  else next.delete(itemId);
  return { ...state, ticks: { ...state.ticks, [date]: [...next] } };
}

export function withEnabled(state: ChecklistState, id: ChecklistTemplateId, enabled: boolean): ChecklistState {
  return { ...state, enabled: { ...state.enabled, [id]: enabled } };
}

/** Store without a leading #. Empty becomes null. */
export function normalizeCaseId(value: string | null | undefined): string | null {
  if (value == null) return null;
  let v = value.trim();
  if (v.startsWith("#")) v = v.slice(1).trim();
  return v || null;
}

export function caseChip(id: string): string {
  return id.startsWith("#") ? id : `#${id}`;
}

/** Whole Stockholm calendar days from `from` to `to`. Both are YYYY-MM-DD. */
export function calendarDaysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number) as [number, number, number];
  const [y2, m2, d2] = to.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function oneOnOneView(lastOneOnOneOn: string | null, oneOnOneIntervalDays: number, today: string): Pick<Employee, "lastOneOnOneOn" | "oneOnOneIntervalDays" | "daysSinceLastOneOnOne" | "oneOnOneOverdue"> {
  const interval = oneOnOneIntervalDays > 0 ? oneOnOneIntervalDays : 14;
  if (!lastOneOnOneOn) {
    return { lastOneOnOneOn: null, oneOnOneIntervalDays: interval, daysSinceLastOneOnOne: null, oneOnOneOverdue: true };
  }
  const daysSinceLastOneOnOne = calendarDaysBetween(lastOneOnOneOn, today);
  return {
    lastOneOnOneOn,
    oneOnOneIntervalDays: interval,
    daysSinceLastOneOnOne,
    oneOnOneOverdue: daysSinceLastOneOnOne >= interval,
  };
}

/** Move lastOneOnOneOn forward to today. Never moves it backward. */
export function bumpedOneOnOne(current: string | null, today: string): string {
  if (!current || current < today) return today;
  return current;
}

export function shiftCoversDate(shift: Pick<Shift, "startsAt" | "endsAt">, date: string): boolean {
  const start = stockholmDateTime(date, "00:00").getTime();
  const end = stockholmDateTime(addDays(date, 1), "00:00").getTime();
  return new Date(shift.startsAt).getTime() < end && new Date(shift.endsAt).getTime() > start;
}

export function absenceCovers(absence: Pick<Absence, "startsOn" | "endsOn">, date: string): boolean {
  return absence.startsOn <= date && absence.endsOn >= date;
}

export function absencesOn(rows: Absence[], date: string): Absence[] {
  return rows
    .filter((row) => absenceCovers(row, date))
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.employeeId.localeCompare(b.employeeId) || a.id.localeCompare(b.id));
}

/** sick, vab, vacation, leave and other drop coverage. late does not. */
export function absenceDropsCoverage(kind: Absence["kind"]): boolean {
  return kind !== "late";
}

function dayFlags(absences: Absence[], date: string): Map<string, { absent: boolean; late: boolean }> {
  const flags = new Map<string, { absent: boolean; late: boolean }>();
  for (const row of absences) {
    if (!absenceCovers(row, date)) continue;
    const current = flags.get(row.employeeId) ?? { absent: false, late: false };
    if (row.kind === "late") current.late = true;
    else current.absent = true;
    flags.set(row.employeeId, current);
  }
  return flags;
}

function packArea(
  area: WorkArea,
  rows: Shift[],
  byId: Map<string, Employee>,
  flags: Map<string, { absent: boolean; late: boolean }>,
): AreaCoverage {
  const seen = new Map<string, Employee>();
  for (const row of rows) {
    const employee = byId.get(row.employeeId);
    if (employee) seen.set(employee.id, employee);
  }
  const people = [...seen.values()]
    .sort((a, b) => a.name.localeCompare(b.name, "sv") || a.id.localeCompare(b.id))
    .map((employee) => {
      const flag = flags.get(employee.id) ?? { absent: false, late: false };
      return { employee, absent: flag.absent, late: flag.late && !flag.absent };
    });
  const assignedCount = people.filter((person) => !person.absent).length;
  return { area, people, assignedCount, understaffed: assignedCount < area.minStaff };
}

export function buildCoverage(
  areas: WorkArea[],
  shifts: Shift[],
  absences: Absence[],
  employees: Employee[],
  date: string,
): AreaCoverage[] {
  const byId = new Map(employees.map((employee) => [employee.id, employee]));
  const flags = dayFlags(absences, date);
  const dayShifts = shifts.filter((shift) => shiftCoversDate(shift, date));
  const visible = areas
    .filter((area) => !area.archived || dayShifts.some((shift) => shift.workAreaId === area.id))
    .slice()
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort - b.sort || a.name.localeCompare(b.name, "sv"));
  const rows = visible.map((area) => packArea(area, dayShifts.filter((shift) => shift.workAreaId === area.id), byId, flags));
  const loose = dayShifts.filter((shift) => !shift.workAreaId);
  if (loose.length) {
    rows.push(packArea({
      id: "",
      name: "Utan område",
      minStaff: 0,
      archived: false,
      sort: 10_000,
      createdAt: "",
    }, loose, byId, flags));
  }
  return rows;
}

export function isFollowUpOverdue(item: Pick<FollowUp, "remindAt" | "allDay" | "done">, today: string, now = new Date()): boolean {
  if (item.done) return false;
  const date = localDate(new Date(item.remindAt));
  if (item.allDay) return date < today;
  return new Date(item.remindAt).getTime() < now.getTime();
}

export function isVipFollowUp(item: Pick<FollowUp, "vip" | "done">): boolean {
  return item.vip === true && !item.done;
}

export function followUpsForToday(rows: FollowUp[], date: string, now = new Date()): FollowUp[] {
  return rows
    .filter((row) => !row.done && (row.vip === true || localDate(new Date(row.remindAt)) <= date))
    .sort((a, b) => compareFollowUps(a, b, date, now));
}

export function compareFollowUps(a: FollowUp, b: FollowUp, today: string, now = new Date()): number {
  const done = Number(a.done) - Number(b.done);
  if (done) return done;
  const vip = Number(!isVipFollowUp(a)) - Number(!isVipFollowUp(b));
  if (vip) return vip;
  const over = Number(!isFollowUpOverdue(a, today, now)) - Number(!isFollowUpOverdue(b, today, now));
  if (over) return over;
  const at = new Date(a.remindAt).getTime() - new Date(b.remindAt).getTime();
  if (at) return at;
  return a.title.localeCompare(b.title, "sv") || a.id.localeCompare(b.id);
}

function addMonthsClamped(date: string, n: number): string {
  const [ys, ms, ds] = date.split("-");
  const y = Number(ys);
  const m = Number(ms);
  const d = Number(ds);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(d, last);
  const yy = target.getUTCFullYear();
  const mm = String(target.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function advanceDate(date: string, repeat: FollowUpRepeat): string {
  if (repeat === "daily") return addDays(date, 1);
  if (repeat === "weekly") return addDays(date, 7);
  if (repeat === "biweekly") return addDays(date, 14);
  if (repeat === "every4weeks") return addDays(date, 28);
  if (repeat === "monthly") return addMonthsClamped(date, 1);
  return date;
}

/** One step after remindAt, same Stockholm wall-clock time. Month-end clamps. */
export function nextRemindAt(item: Pick<FollowUp, "remindAt" | "allDay" | "repeat">): { remindAt: string; allDay: boolean } | null {
  if (item.repeat === "none") return null;
  const date = localDate(new Date(item.remindAt));
  const time = item.allDay ? "00:00" : formatHm(item.remindAt);
  const nextDate = advanceDate(date, item.repeat);
  return { remindAt: stockholmDateTime(nextDate, time).toISOString(), allDay: item.allDay };
}

export function snoozeRemindAt(kind: "hour" | "tomorrow_9" | "next_week", now = new Date()): { remindAt: string; allDay: false } {
  if (kind === "hour") return { remindAt: new Date(now.getTime() + 3_600_000).toISOString(), allDay: false };
  const day = addDays(stockholmToday(now), kind === "tomorrow_9" ? 1 : 7);
  return { remindAt: stockholmDateTime(day, "09:00").toISOString(), allDay: false };
}

export function tasksForDate(tasks: Task[], date: string): { due: Task[]; overdue: Task[] } {
  const open = tasks.filter((task) => task.status !== "done");
  const due = open.filter((task) => task.dueAt && localDate(new Date(task.dueAt)) === date).sort((a, b) => compareTasks(a, b, date));
  const overdue = open.filter((task) => task.dueAt && localDate(new Date(task.dueAt)) < date).sort((a, b) => compareTasks(a, b, date));
  return { due, overdue };
}

export function reminderDue(weeks: 2 | 4, now = new Date()): string {
  return stockholmDateTime(addDays(stockholmToday(now), weeks * 7), "09:00").toISOString();
}

function personName(employees: Employee[], id: string | null): string | null {
  if (!id) return null;
  return employees.find((employee) => employee.id === id)?.name ?? null;
}

function areaName(areas: WorkArea[], id: string | null): string | null {
  if (!id) return null;
  return areas.find((area) => area.id === id)?.name ?? null;
}

function absenceKindLabel(kind: Absence["kind"]): string {
  if (kind === "sick") return "Sjuk";
  if (kind === "vab") return "VAB";
  if (kind === "vacation") return "Semester";
  if (kind === "leave") return "Ledig";
  if (kind === "late") return "Sen";
  return "Övrigt";
}

/** Swedish plain text: understaffed areas, absences, and open escalations due today or earlier. */
export function handoverSummary(input: {
  date: string;
  employees: Employee[];
  shifts: Shift[];
  workAreas: WorkArea[];
  absences: Absence[];
  followUps: FollowUp[];
  incidents?: Incident[];
}): string {
  const { date, employees } = input;
  const lines: string[] = [`Skiftöverlämning · ${formatDay(date)}`, ""];

  const incidentLines = handoverIncidentLines(input.incidents ?? [], input.workAreas, date);
  if (incidentLines.length) {
    lines.push(...incidentLines, "");
  }

  const vips = input.followUps
    .filter((row) => isVipFollowUp(row))
    .sort((a, b) => a.remindAt.localeCompare(b.remindAt) || a.title.localeCompare(b.title, "sv"));
  if (vips.length) {
    lines.push("VIP-ärenden");
    for (const row of vips) {
      const bits = [row.title];
      if (row.caseId) bits.push(caseChip(row.caseId));
      const area = areaName(input.workAreas, row.workAreaId);
      const who = personName(employees, row.employeeId);
      if (area) bits.push(area);
      if (who) bits.push(who);
      bits.push(formatDay(row.remindAt));
      lines.push(`- ${bits.join(" · ")}`);
    }
    lines.push("");
  }

  lines.push("Underbemannat");
  const under = buildCoverage(input.workAreas, input.shifts, input.absences, employees, date)
    .filter((row) => row.area.id && row.understaffed);
  if (!under.length) lines.push("- Ingen underbemanning");
  for (const row of under) lines.push(`- ${row.area.name}: ${row.assignedCount} av ${row.area.minStaff}`);

  lines.push("", "Frånvaro");
  const off = absencesOn(input.absences, date);
  if (!off.length) lines.push("- Ingen frånvaro");
  for (const row of off) {
    const who = personName(employees, row.employeeId) ?? "Okänd";
    const until = row.endsOn > date ? ` · till ${formatDay(row.endsOn)}` : "";
    const note = row.note ? ` · ${row.note}` : "";
    lines.push(`- ${who} · ${absenceKindLabel(row.kind)}${until}${note}`);
  }

  lines.push("", "Öppna eskaleringar");
  const escalations = input.followUps
    .filter((row) => !row.done && row.tag === "escalation" && localDate(new Date(row.remindAt)) <= date)
    .sort((a, b) => a.remindAt.localeCompare(b.remindAt) || a.title.localeCompare(b.title, "sv"));
  if (!escalations.length) lines.push("- Inga öppna eskaleringar");
  for (const row of escalations) {
    const bits = [row.title];
    if (row.caseId) bits.push(caseChip(row.caseId));
    const area = areaName(input.workAreas, row.workAreaId);
    const who = personName(employees, row.employeeId);
    if (area) bits.push(area);
    if (who) bits.push(who);
    bits.push(formatDay(row.remindAt));
    lines.push(`- ${bits.join(" · ")}`);
  }

  return lines.join("\n");
}
