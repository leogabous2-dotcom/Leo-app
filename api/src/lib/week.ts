import { addDays, localDate } from "./time.js";

/** Monday of the ISO week containing the given YYYY-MM-DD date. */
export function mondayOf(date: string): string {
  const d = new Date(date + "T00:00:00Z");
  const dow = (d.getUTCDay() + 6) % 7; // Mon = 0
  return addDays(date, -dow);
}

/** ISO week number and ISO week-year of a date. */
export function isoWeekOf(date: string): { isoWeek: number; isoYear: number } {
  const d = new Date(date + "T00:00:00Z");
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3); // Thursday of this week
  const isoYear = d.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Day = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4.getTime() - jan4Day * 86_400_000);
  const isoWeek = 1 + Math.round((d.getTime() - 3 * 86_400_000 - week1Monday.getTime()) / (7 * 86_400_000));
  return { isoWeek, isoYear };
}

export const currentMonday = () => mondayOf(localDate(new Date()));
