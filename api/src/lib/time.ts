export const APP_TZ = "Europe/Stockholm";

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Offset of tz from UTC at the given instant, in ms. */
function tzOffset(at: Date, tz: string): number {
  const p = Object.fromEntries(fmt(tz).formatToParts(at).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** UTC instant of local midnight at the start of YYYY-MM-DD in tz. */
export function zonedDayStart(date: string, tz = APP_TZ): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - tzOffset(new Date(guess), tz);
  t = guess - tzOffset(new Date(t), tz);
  return new Date(t);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** [start, end) UTC instants covering the local day. */
export function dayRange(date: string, tz = APP_TZ) {
  return { start: zonedDayStart(date, tz), end: zonedDayStart(addDays(date, 1), tz) };
}

/** Local calendar date (YYYY-MM-DD) of an instant in tz. */
export function localDate(at: Date, tz = APP_TZ): string {
  const p = Object.fromEntries(fmt(tz).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** month = YYYY-MM. Returns first day, first day of next month, and all dates in the month. */
export function monthInfo(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const start = `${month}-01`;
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const days: string[] = [];
  for (let d = start; d < next; d = addDays(d, 1)) days.push(d);
  return { start, next, days };
}
