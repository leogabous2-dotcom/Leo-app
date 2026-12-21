import { addDays } from "./time";

const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const MONTHS_SV = ["jan", "feb", "mar", "apr", "maj", "jun", "jul", "aug", "sep", "okt", "nov", "dec"] as const;

export type CelebrationKind = "birthday" | "anniversary";

export type Celebration = {
  kind: CelebrationKind;
  employeeId: string;
  name: string;
  daysUntil: 0 | 1;
  years?: number;
  label: string;
};

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/** Parse `MM-DD`. Feb 29 is allowed. */
export function parseBirthday(value: string | null | undefined): { month: number; day: number } | null {
  if (!value || !MONTH_DAY.test(value)) return null;
  const month = Number(value.slice(0, 2));
  const day = Number(value.slice(3, 5));
  if (month === 2) return day <= 29 ? { month, day } : null;
  if (day > daysInMonth(2025, month)) return null;
  return { month, day };
}

export function normalizeBirthday(value: string | null | undefined): string | null {
  const parsed = parseBirthday(value);
  if (!parsed) return null;
  return `${String(parsed.month).padStart(2, "0")}-${String(parsed.day).padStart(2, "0")}`;
}

/**
 * Calendar date of a month-day in `year`.
 * 29 Feb is observed on 28 Feb in non-leap years.
 */
export function observedMonthDay(year: number, month: number, day: number): string {
  let observed = day;
  if (month === 2 && day === 29 && !isLeapYear(year)) observed = 28;
  const max = daysInMonth(year, month);
  if (observed > max) observed = max;
  return `${year}-${String(month).padStart(2, "0")}-${String(observed).padStart(2, "0")}`;
}

export function calendarDaysBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = to.split("-").map(Number) as [number, number, number];
  const a = Date.UTC(fy, fm - 1, fd);
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((b - a) / 86_400_000);
}

export function nextMonthDay(today: string, month: number, day: number): string {
  const year = Number(today.slice(0, 4));
  const thisYear = observedMonthDay(year, month, day);
  if (thisYear >= today) return thisYear;
  return observedMonthDay(year + 1, month, day);
}

export function formatBirthday(value: string | null | undefined): string | null {
  const parsed = parseBirthday(value);
  if (!parsed) return null;
  return `${parsed.day} ${MONTHS_SV[parsed.month - 1]}`;
}

export function formatStartDate(startDate: string | null | undefined, today: string): string | null {
  if (!startDate || !DATE_ONLY.test(startDate)) return null;
  const year = startDate.slice(0, 4);
  const month = Number(startDate.slice(5, 7));
  const day = Number(startDate.slice(8, 10));
  const started = `${day} ${MONTHS_SV[month - 1]} ${year}`;
  const next = nextAnniversary(startDate, today);
  if (!next) return started;
  const nextDay = Number(next.date.slice(8, 10));
  const nextMonth = Number(next.date.slice(5, 7));
  return `${started} · ${next.years} år ${nextDay} ${MONTHS_SV[nextMonth - 1]}`;
}

export function yearsCompleted(startDate: string, onDate: string): number {
  if (!DATE_ONLY.test(startDate) || !DATE_ONLY.test(onDate) || onDate < startDate) return 0;
  const startYear = Number(startDate.slice(0, 4));
  const month = Number(startDate.slice(5, 7));
  const day = Number(startDate.slice(8, 10));
  const year = Number(onDate.slice(0, 4));
  const anniversary = observedMonthDay(year, month, day);
  const years = year - startYear;
  return onDate >= anniversary ? years : years - 1;
}

export function nextAnniversary(startDate: string, today: string): { date: string; years: number } | null {
  if (!DATE_ONLY.test(startDate)) return null;
  const month = Number(startDate.slice(5, 7));
  const day = Number(startDate.slice(8, 10));
  const startYear = Number(startDate.slice(0, 4));
  const date = nextMonthDay(today < startDate ? startDate : today, month, day);
  const years = Number(date.slice(0, 4)) - startYear;
  return { date, years };
}

export function celebrationsFor(
  employees: { id: string; name: string; active?: boolean; birthday?: string | null; startDate?: string | null; startedOn?: string | null }[],
  today: string,
): Celebration[] {
  const tomorrow = addDays(today, 1);
  const rows: Celebration[] = [];
  for (const employee of employees) {
    if (employee.active === false) continue;
    const birthday = parseBirthday(employee.birthday);
    if (birthday) {
      const next = nextMonthDay(today, birthday.month, birthday.day);
      const until = calendarDaysBetween(today, next);
      if (until === 0 || until === 1) {
        rows.push({
          kind: "birthday",
          employeeId: employee.id,
          name: employee.name,
          daysUntil: until,
          label: until === 0 ? `🎂 ${employee.name} fyller år idag` : `🎂 ${employee.name} fyller år imorgon`,
        });
      }
    }
    const startDate = employee.startDate ?? employee.startedOn ?? null;
    if (startDate && DATE_ONLY.test(startDate)) {
      const next = nextAnniversary(startDate, today);
      if (next && next.years >= 1) {
        const until = calendarDaysBetween(today, next.date);
        if ((until === 0 || until === 1) && (next.date === today || next.date === tomorrow)) {
          rows.push({
            kind: "anniversary",
            employeeId: employee.id,
            name: employee.name,
            daysUntil: until as 0 | 1,
            years: next.years,
            label: until === 0
              ? `🎉 ${employee.name} · ${next.years} år på jobbet idag`
              : `🎉 ${employee.name} · ${next.years} år på jobbet imorgon`,
          });
        }
      }
    }
  }
  return rows.sort((a, b) => a.daysUntil - b.daysUntil || a.name.localeCompare(b.name, "sv") || a.kind.localeCompare(b.kind));
}
