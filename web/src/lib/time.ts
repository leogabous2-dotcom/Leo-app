/** Europe/Stockholm calendar helpers. Week starts Monday. Clock is 24-hour. */

export const TZ = "Europe/Stockholm";

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

function partsOf(at: Date, tz = TZ) {
  const p = Object.fromEntries(fmt(tz).formatToParts(at).map((x) => [x.type, x.value]));
  let hour = p.hour ?? "00";
  if (hour === "24") hour = "00";
  return {
    year: p.year ?? "1970",
    month: p.month ?? "01",
    day: p.day ?? "01",
    hour,
    minute: p.minute ?? "00",
    second: p.second ?? "00",
  };
}

/** Offset of Europe/Stockholm from UTC at the given instant, in ms. */
function tzOffset(at: Date, tz = TZ): number {
  const p = partsOf(at, tz);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** UTC instant of a Stockholm wall-clock date and HH:MM. */
export function stockholmDateTime(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm, 0);
  let t = guess - tzOffset(new Date(guess));
  t = guess - tzOffset(new Date(t));
  return new Date(t);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  const yy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${yy}-${mm}`;
}

/** Local calendar date (YYYY-MM-DD) of an instant in Europe/Stockholm. */
export function localDate(at: Date, tz = TZ): string {
  const p = partsOf(at, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

export function stockholmToday(now = new Date()): string {
  return localDate(now);
}

export function stockholmMonth(now = new Date()): string {
  return stockholmToday(now).slice(0, 7);
}

export function formatHm(input: string | Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  const p = partsOf(date);
  return `${p.hour}:${p.minute}`;
}

/** "ons 16 dec" — weekday and month without a trailing dot. */
export function formatDay(input: string | Date): string {
  const date = typeof input === "string"
    ? (input.length === 10 ? stockholmDateTime(input, "12:00") : new Date(input))
    : input;
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value?.replace(/\.$/, "") ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}`;
}

/** "dec 2026" */
export function formatMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1, 15, 12));
  const raw = new Intl.DateTimeFormat("sv-SE", { timeZone: "UTC", month: "short" }).format(date).replace(/\.$/, "");
  return `${raw} ${y}`;
}

export function monthLetter(month: string): string {
  const label = formatMonthLabel(month);
  return (label[0] ?? "?").toUpperCase();
}

export function mondayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(y, m - 1, d));
  const day = utc.getUTCDay() || 7;
  return addDays(date, 1 - day);
}

/** ISO week number (Monday-first). */
export function isoWeek(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(y, m - 1, d));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  return Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

/** "14–20 dec" or "28 dec–3 jan". */
export function formatWeekRange(monday: string): string {
  const end = addDays(monday, 6);
  const a = formatDay(monday).split(" ");
  const b = formatDay(end).split(" ");
  const aDay = a[1] ?? "";
  const aMonth = a[2] ?? "";
  const bDay = b[1] ?? "";
  const bMonth = b[2] ?? "";
  if (aMonth === bMonth) return `${aDay}–${bDay} ${aMonth}`;
  return `${aDay} ${aMonth}–${bDay} ${bMonth}`;
}

export function weekdayShort(date: string): string {
  return formatDay(date).split(" ")[0] ?? "";
}

export function dayOfMonth(date: string): string {
  return date.slice(8, 10).replace(/^0/, "");
}

export function daysLeftInMonth(month: string, today: string): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  if (today.slice(0, 7) > month) return 0;
  const start = today.slice(0, 7) < month ? `${month}-01` : today;
  let n = 0;
  for (let d = start; d < next; d = addDays(d, 1)) n++;
  return n;
}

export function monthEnd(month: string): string {
  return addDays(addMonths(month, 1) + "-01", -1);
}

export function nextFullHour(now = new Date()): string {
  const p = partsOf(now);
  let h = Number(p.hour);
  if (p.minute !== "00" || p.second !== "00") h += 1;
  if (h >= 24) h = 0;
  return `${String(h).padStart(2, "0")}:00`;
}

/** Build a shift interval. Equal times are not overnight; the caller rejects them. */
export function shiftInterval(date: string, start: string, end: string): { startsAt: Date; endsAt: Date; overnight: boolean } {
  const s = start.slice(0, 5);
  const e = end.slice(0, 5);
  const overnight = e < s;
  return {
    startsAt: stockholmDateTime(date, s),
    endsAt: stockholmDateTime(overnight ? addDays(date, 1) : date, e),
    overnight,
  };
}

export function isOngoing(startsAt: string, endsAt: string, now = new Date()): boolean {
  const t = now.getTime();
  return t >= new Date(startsAt).getTime() && t < new Date(endsAt).getTime();
}

export function spansNextDay(startsAt: string, endsAt: string): boolean {
  return localDate(new Date(endsAt)) > localDate(new Date(startsAt));
}

export function compactClock(hm: string): string {
  const v = hm.slice(0, 5);
  return v.endsWith(":00") ? v.slice(0, 2) : v;
}

export function hm(value: string): string {
  return value.slice(0, 5);
}

export function templateOvernight(startTime: string, endTime: string): boolean {
  return hm(endTime) <= hm(startTime);
}
