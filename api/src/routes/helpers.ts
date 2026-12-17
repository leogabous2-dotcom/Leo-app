import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { inArray } from "drizzle-orm";
import { employees, tasks, workAreas } from "../db/schema.js";
import type { DbOrTx } from "../db/client.js";
import { unprocessable } from "../lib/errors.js";
import { APP_TZ, addDays, dayRange, zonedDayStart } from "../lib/time.js";

export const toDate = (s: string | null | undefined) => (s == null ? s : new Date(s));

/** Lower bound for a range filter: timestamps as-is; dates = start of that day in Stockholm. */
export function lowerBound(v: string | undefined): Date | undefined {
  if (!v) return undefined;
  return v.length === 10 ? zonedDayStart(v, APP_TZ) : new Date(v);
}
/** Upper bound (exclusive) for a range filter: timestamps as-is (inclusive -> +1ms); dates = start of next day. */
export function upperBoundExclusive(v: string | undefined): Date | undefined {
  if (!v) return undefined;
  return v.length === 10 ? dayRange(v, APP_TZ).end : new Date(new Date(v).getTime() + 1);
}

export async function assertEmployeeOwned(db: DbOrTx, ownerId: string, id: string | null | undefined, field = "employeeId") {
  if (!id) return;
  const [e] = await db.select({ id: employees.id }).from(employees)
    .where(and(eq(employees.id, id), eq(employees.ownerId, ownerId)));
  if (!e) throw unprocessable("Okänd anställd", { [field]: "Den anställda hittades inte" });
}
export async function assertTaskOwned(db: DbOrTx, ownerId: string, id: string | null | undefined, field = "taskId") {
  if (!id) return;
  const [t] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, id), eq(tasks.ownerId, ownerId)));
  if (!t) throw unprocessable("Okänd uppgift", { [field]: "Uppgiften hittades inte" });
}

export async function assertWorkAreaOwned(db: DbOrTx, ownerId: string, id: string | null | undefined, field = "workAreaId") {
  if (!id) return;
  const [w] = await db.select({ id: workAreas.id }).from(workAreas)
    .where(and(eq(workAreas.id, id), eq(workAreas.ownerId, ownerId)));
  if (!w) throw unprocessable("Okänt arbetsområde", { [field]: "Arbetsområdet hittades inte" });
}

/** Deduplicated ids; 422 if any does not belong to the owner. */
export async function validateWorkAreaIds(db: DbOrTx, ownerId: string, ids: string[] | undefined): Promise<string[] | undefined> {
  if (ids === undefined) return undefined;
  const uniq = [...new Set(ids)];
  if (!uniq.length) return uniq;
  const rows = await db.select({ id: workAreas.id }).from(workAreas)
    .where(and(eq(workAreas.ownerId, ownerId), inArray(workAreas.id, uniq)));
  if (rows.length !== uniq.length) throw unprocessable("Okänt arbetsområde", { workAreaIds: "Ett eller flera arbetsområden hittades inte" });
  return uniq;
}
