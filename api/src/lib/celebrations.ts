import { addDays } from "./time.js";

const md = (date: string) => date.slice(5);

/** Days in month (Feb allows 29 so leap-day birthdays are valid). */
function validMonthDay(m: number, d: number) {
  const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] ?? 0;
  return d >= 1 && d <= max;
}
export function isValidBirthday(v: string) {
  if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(v)) return false;
  return validMonthDay(+v.slice(0, 2), +v.slice(3));
}
export function isValidStartDate(v: string) {
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(v)) return false;
  const dt = new Date(v + "T00:00:00Z");
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === v;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Occurrence of MM-DD in a given year; Feb 29 falls on Feb 28 in non-leap years. */
function occurrenceIn(year: number, monthDay: string) {
  if (monthDay === "02-29" && !isLeap(year)) return year + "-02-28";
  return year + "-" + monthDay;
}

/** Next occurrence (on or after `from`) of an annual MM-DD, with days until it. */
export function nextAnnual(from: string, monthDay: string): { date: string; daysUntil: number } {
  const y = +from.slice(0, 4);
  for (const year of [y, y + 1]) {
    const date = occurrenceIn(year, monthDay);
    if (date >= from) {
      const daysUntil = Math.round((Date.parse(date + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000);
      return { date, daysUntil };
    }
  }
  const date = occurrenceIn(y + 2, monthDay);
  return { date, daysUntil: 999 };
}
void addDays; void md;

export interface PersonDates { id: string; name: string; birthday: string | null; startDate: string | null }

export function upcomingBirthdays(from: string, people: PersonDates[], windowDays = 14) {
  return people.filter((p) => p.birthday).map((p) => {
    const { date, daysUntil } = nextAnnual(from, p.birthday!);
    return { employeeId: p.id, employeeName: p.name, birthday: p.birthday!, date, daysUntil, isToday: daysUntil === 0 };
  }).filter((x) => x.daysUntil <= windowDays)
    .sort((a, b) => a.daysUntil - b.daysUntil || a.employeeName.localeCompare(b.employeeName, "sv"));
}

export function upcomingAnniversaries(from: string, people: PersonDates[], windowDays = 14) {
  return people.filter((p) => p.startDate).map((p) => {
    const { date, daysUntil } = nextAnnual(from, p.startDate!.slice(5));
    const years = +date.slice(0, 4) - +p.startDate!.slice(0, 4);
    return { employeeId: p.id, employeeName: p.name, startDate: p.startDate!, date, years, daysUntil, isToday: daysUntil === 0 };
  }).filter((x) => x.daysUntil <= windowDays && x.years >= 1)
    .sort((a, b) => a.daysUntil - b.daysUntil || a.employeeName.localeCompare(b.employeeName, "sv"));
}
