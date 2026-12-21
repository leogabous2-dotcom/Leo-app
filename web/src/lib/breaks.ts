import type { Absence, BreakSlot, Employee, Shift, SkillLevelValue, WorkArea } from "../api/types";
import { absenceCovers, absenceDropsCoverage, shiftCoversDate } from "./service";
import { skillLevelOf } from "./skills";
import { addDays, formatHm, localDate, stockholmDateTime } from "./time";

export type BreakDip = {
  workAreaId: string;
  areaName: string;
  startsAt: string;
  endsAt: string;
  assignedCount: number;
  minStaff: number;
};

export type CoverageCandidate = {
  employee: Employee;
  level: SkillLevelValue;
  currentAreaId: string | null;
  currentAreaName: string | null;
};

function hmOf(value: string): string {
  return value.slice(0, 5);
}

function minutesOf(hm: string): number {
  const [h, m] = hmOf(hm).split(":").map(Number) as [number, number];
  return h * 60 + m;
}

function hmFromMinutes(total: number): string {
  const wrapped = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function breakKindLabel(kind: BreakSlot["kind"]): string {
  return kind === "lunch" ? "Lunch" : "Rast";
}

export function breakChip(slot: Pick<BreakSlot, "kind" | "startsAt" | "endsAt">): string {
  return `${breakKindLabel(slot.kind)} ${hmOf(slot.startsAt)}–${hmOf(slot.endsAt)}`;
}

export function breaksOn(rows: BreakSlot[], date: string): BreakSlot[] {
  return rows
    .filter((row) => row.date === date)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.endsAt.localeCompare(b.endsAt) || a.id.localeCompare(b.id));
}

function shiftCoversSlot(shift: Shift, date: string, startHm: string, endHm: string): boolean {
  const start = stockholmDateTime(date, hmOf(startHm)).getTime();
  let endDate = date;
  let endClock = hmOf(endHm);
  if (minutesOf(endHm) <= minutesOf(startHm)) {
    endDate = addDays(date, 1);
  }
  const end = stockholmDateTime(endDate, endClock).getTime();
  return new Date(shift.startsAt).getTime() < end && new Date(shift.endsAt).getTime() > start;
}

function breakCoversSlot(slot: BreakSlot, startHm: string, endHm: string): boolean {
  const a0 = minutesOf(slot.startsAt);
  const a1 = minutesOf(slot.endsAt);
  const b0 = minutesOf(startHm);
  const b1 = minutesOf(endHm) <= minutesOf(startHm) ? minutesOf(endHm) + 24 * 60 : minutesOf(endHm);
  const end = a1 <= a0 ? a1 + 24 * 60 : a1;
  return a0 < b1 && end > b0;
}

function employeeAbsent(absences: Absence[], employeeId: string, date: string): boolean {
  return absences.some((row) => row.employeeId === employeeId && absenceCovers(row, date) && absenceDropsCoverage(row.kind));
}

function areaForEmployee(shifts: Shift[], breaks: BreakSlot[], employeeId: string, date: string, startHm: string, endHm: string): string | null {
  const covering = shifts.filter((shift) => shift.employeeId === employeeId && shiftCoversSlot(shift, date, startHm, endHm));
  const fromBreak = breaks.find((row) => row.employeeId === employeeId && row.date === date && breakCoversSlot(row, startHm, endHm) && row.workAreaId);
  if (fromBreak?.workAreaId) return fromBreak.workAreaId;
  return covering.find((shift) => shift.workAreaId)?.workAreaId ?? covering[0]?.workAreaId ?? null;
}

/** Upcoming understaffed slots caused by overlapping breaks. Already-short areas without a break dip are omitted. */
export function detectBreakDips(input: {
  date: string;
  areas: WorkArea[];
  shifts: Shift[];
  absences: Absence[];
  breaks: BreakSlot[];
  employees: Employee[];
  now?: Date;
}): BreakDip[] {
  const { date, areas, shifts, absences, employees } = input;
  const dayBreaks = breaksOn(input.breaks, date);
  if (!dayBreaks.length) return [];
  const activeIds = new Set(employees.filter((row) => row.active).map((row) => row.id));
  const points = new Set<number>();
  for (const row of dayBreaks) {
    points.add(minutesOf(row.startsAt));
    const end = minutesOf(row.endsAt);
    points.add(end <= minutesOf(row.startsAt) ? end + 24 * 60 : end);
  }
  const bounds = [...points].sort((a, b) => a - b);
  const now = input.now ?? new Date();
  const today = localDate(now);
  const nowMin = today === date ? minutesOf(formatHm(now)) : -1;
  const dips: BreakDip[] = [];

  for (const area of areas.filter((row) => !row.archived && row.minStaff > 0 && row.id)) {
    let open: BreakDip | null = null;
    for (let i = 0; i < bounds.length - 1; i++) {
      const startMin = bounds[i]!;
      const endMin = bounds[i + 1]!;
      if (endMin <= startMin) continue;
      const startHm = hmFromMinutes(startMin);
      const endHm = hmFromMinutes(endMin);
      if (date === today && endMin <= nowMin) {
        if (open) {
          dips.push(open);
          open = null;
        }
        continue;
      }
      const scheduled = new Set<string>();
      const onBreak = new Set<string>();
      for (const shift of shifts) {
        if (!activeIds.has(shift.employeeId)) continue;
        if (!shiftCoversDate(shift, date)) continue;
        if (employeeAbsent(absences, shift.employeeId, date)) continue;
        if (!shiftCoversSlot(shift, date, startHm, endHm)) continue;
        const assigned = areaForEmployee(shifts, dayBreaks, shift.employeeId, date, startHm, endHm);
        if (assigned !== area.id) continue;
        scheduled.add(shift.employeeId);
        const takingBreak = dayBreaks.some((row) => row.employeeId === shift.employeeId && breakCoversSlot(row, startHm, endHm));
        if (takingBreak) onBreak.add(shift.employeeId);
      }
      const withoutBreaks = scheduled.size;
      const withBreaks = scheduled.size - onBreak.size;
      const causedByBreaks = onBreak.size > 0 && withBreaks < area.minStaff && withoutBreaks >= area.minStaff;
      if (causedByBreaks) {
        if (open && open.endsAt === startHm) {
          open.endsAt = endHm;
          open.assignedCount = Math.min(open.assignedCount, withBreaks);
        } else {
          if (open) dips.push(open);
          open = {
            workAreaId: area.id,
            areaName: area.name,
            startsAt: startHm,
            endsAt: endHm,
            assignedCount: withBreaks,
            minStaff: area.minStaff,
          };
        }
      } else if (open) {
        dips.push(open);
        open = null;
      }
    }
    if (open) dips.push(open);
  }

  return dips.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.areaName.localeCompare(b.areaName, "sv"));
}

export function formatBreakDip(dip: BreakDip): string {
  return `${dip.areaName} · ${dip.startsAt}–${dip.endsAt} · Underbemannat`;
}

function currentArea(shifts: Shift[], employeeId: string, date: string, now: Date): { id: string | null; name: string | null } {
  const covering = shifts
    .filter((shift) => shift.employeeId === employeeId && shiftCoversDate(shift, date))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const ongoing = covering.find((shift) => new Date(shift.startsAt).getTime() <= now.getTime() && new Date(shift.endsAt).getTime() > now.getTime());
  const shift = ongoing ?? covering[0];
  return { id: shift?.workAreaId ?? null, name: null };
}

export function coverageCandidates(input: {
  areaId: string;
  date: string;
  employees: Employee[];
  shifts: Shift[];
  absences: Absence[];
  areas: WorkArea[];
  now?: Date;
}): { availableToday: CoverageCandidate[]; certifiedOffToday: CoverageCandidate[] } {
  const now = input.now ?? new Date();
  const areaName = new Map(input.areas.map((area) => [area.id, area.name]));
  const scheduled = new Set(
    input.shifts.filter((shift) => shiftCoversDate(shift, input.date)).map((shift) => shift.employeeId),
  );
  const availableToday: CoverageCandidate[] = [];
  const certifiedOffToday: CoverageCandidate[] = [];

  for (const employee of input.employees.filter((row) => row.active)) {
    const level = skillLevelOf(employee, input.areaId);
    if (!level) continue;
    const area = currentArea(input.shifts, employee.id, input.date, now);
    const currentAreaName = area.id ? areaName.get(area.id) ?? null : null;
    const candidate: CoverageCandidate = { employee, level, currentAreaId: area.id, currentAreaName };
    const workingToday = scheduled.has(employee.id);
    const absent = employeeAbsent(input.absences, employee.id, input.date);
    if (workingToday && !absent && area.id !== input.areaId) availableToday.push(candidate);
    if (!workingToday && level === "certified") certifiedOffToday.push(candidate);
  }

  const rank = (a: CoverageCandidate, b: CoverageCandidate) => {
    const level = Number(a.level !== "certified") - Number(b.level !== "certified");
    if (level) return level;
    return a.employee.name.localeCompare(b.employee.name, "sv") || a.employee.id.localeCompare(b.employee.id);
  };
  availableToday.sort(rank);
  certifiedOffToday.sort(rank);
  return { availableToday, certifiedOffToday };
}

export function absenceExplainsUnderstaffing(input: {
  areaId: string;
  date: string;
  employees: Employee[];
  shifts: Shift[];
  absences: Absence[];
}): { name: string; kind: Absence["kind"] } | null {
  const byId = new Map(input.employees.map((row) => [row.id, row]));
  const scheduled = input.shifts.filter((shift) => shift.workAreaId === input.areaId && shiftCoversDate(shift, input.date));
  for (const shift of scheduled) {
    const absence = input.absences.find((row) => row.employeeId === shift.employeeId && absenceCovers(row, input.date) && absenceDropsCoverage(row.kind));
    if (!absence) continue;
    const name = byId.get(shift.employeeId)?.name;
    if (name) return { name, kind: absence.kind };
  }
  return null;
}
