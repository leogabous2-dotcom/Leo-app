import type { DbOrTx } from "../db/client.js";
import { employees } from "../db/schema.js";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { addDays, localDate } from "./time.js";

export const DEFAULT_ONE_ON_ONE_INTERVAL_DAYS = 14;

/** Whole calendar days between two YYYY-MM-DD dates (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

/** Computed 1:1 fields for an employee, as of the given Stockholm date. */
export function oneOnOneStatus(e: { lastOneOnOneOn: string | null; oneOnOneIntervalDays: number | null }, today: string) {
  const daysSinceLastOneOnOne = e.lastOneOnOneOn ? daysBetween(e.lastOneOnOneOn, today) : null;
  const interval = e.oneOnOneIntervalDays ?? DEFAULT_ONE_ON_ONE_INTERVAL_DAYS;
  return {
    daysSinceLastOneOnOne,
    oneOnOneOverdue: daysSinceLastOneOnOne === null || daysSinceLastOneOnOne >= interval,
  };
}

/** Records a 1:1 on the given Stockholm date if it is newer than the stored one (or none is stored). */
export async function recordOneOnOne(db: DbOrTx, ownerId: string, employeeId: string | null | undefined, on = localDate(new Date())) {
  if (!employeeId) return;
  await db.update(employees).set({ lastOneOnOneOn: on })
    .where(and(eq(employees.id, employeeId), eq(employees.ownerId, ownerId),
      or(isNull(employees.lastOneOnOneOn), lt(employees.lastOneOnOneOn, on))));
}

const parts = (at: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Stockholm", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}`, ms: at.getMilliseconds() };
};

function offsetMs(at: Date): number {
  const p = parts(at);
  const asUtc = Date.parse(`${p.date}T${p.time}Z`);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Instant for a Stockholm local date + HH:MM:SS (ms preserved). */
export function stockholmInstant(date: string, time: string, ms = 0): Date {
  const guess = Date.parse(`${date}T${time}Z`);
  let t = guess - offsetMs(new Date(guess));
  t = guess - offsetMs(new Date(t));
  return new Date(t + ms);
}

export type Repeat = "none" | "daily" | "weekly" | "biweekly" | "monthly";

/** Next occurrence of a repeating reminder: same Stockholm wall-clock time, +1/7/14 days or +1 calendar month (clamped to month end). */
export function nextOccurrence(remindAt: Date, repeat: Repeat): Date {
  const { date, time, ms } = parts(remindAt);
  if (repeat === "daily") return stockholmInstant(addDays(date, 1), time, ms);
  if (repeat === "weekly") return stockholmInstant(addDays(date, 7), time, ms);
  if (repeat === "biweekly") return stockholmInstant(addDays(date, 14), time, ms);
  if (repeat === "monthly") {
    const [y, m, d] = date.split("-").map(Number) as [number, number, number];
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    const nd = Math.min(d, lastDay);
    return stockholmInstant(`${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`, time, ms);
  }
  return remindAt;
}

export type SnoozePreset = "1h" | "tomorrow_9" | "next_week";
export function snoozeUntil(preset: SnoozePreset, now = new Date()): Date {
  if (preset === "1h") return new Date(now.getTime() + 3_600_000);
  const today = localDate(now);
  return stockholmInstant(addDays(today, preset === "tomorrow_9" ? 1 : 7), "09:00:00");
}
void sql;
