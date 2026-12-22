import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gt, gte, lt, lte, ne, type SQL } from "drizzle-orm";
import { absences, breaks, employees, shifts, workAreas } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { breakOut } from "../lib/serialize.js";
import { dayRange, localDate } from "../lib/time.js";
import { computeBreakDips, type BreakDip } from "../lib/breaks.js";
import { parse } from "../app.js";
import { BreakListQuery, BreakSlotCreate, BreakSlotPatch, IdParams } from "../schemas.js";
import { assertEmployeeOwned, assertWorkAreaOwned } from "./helpers.js";

/** Minutes since local midnight (Stockholm) of `date`, clamped to [0, 1440]. */
export function localMinuteOn(date: string) {
  const { start, end } = dayRange(date);
  return (d: Date, isEnd: boolean) => {
    if (d <= start) return 0;
    if (d >= end) return 1440;
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", hourCycle: "h23", hour: "2-digit", minute: "2-digit" })
      .formatToParts(d).map((x) => [x.type, x.value]));
    const m = (+p.hour! % 24) * 60 + +p.minute!;
    void isEnd;
    return m;
  };
}

/** Breaks on a date with employee names. */
export async function loadBreaks(db: any, ownerId: string, date: string) {
  return db.select({
    id: breaks.id, employeeId: breaks.employeeId, date: breaks.date, kind: breaks.kind, startsAt: breaks.startsAt, endsAt: breaks.endsAt,
    workAreaId: breaks.workAreaId, createdAt: breaks.createdAt, updatedAt: breaks.updatedAt, employeeName: employees.name,
  }).from(breaks).innerJoin(employees, eq(employees.id, breaks.employeeId))
    .where(and(eq(breaks.ownerId, ownerId), eq(breaks.date, date)))
    .orderBy(asc(breaks.startsAt), asc(employees.name), asc(breaks.id));
}

/** Break dips for a date. Breaks without a work area use the area of the employee's shift that day. */
export async function loadBreakDips(db: any, ownerId: string, date: string, dayBreaks?: any[]): Promise<BreakDip[]> {
  const { start, end } = dayRange(date);
  const [areas, shs, abs, brs] = await Promise.all([
    db.select().from(workAreas).where(and(eq(workAreas.ownerId, ownerId), eq(workAreas.archived, false))),
    db.select().from(shifts).where(and(eq(shifts.ownerId, ownerId), lt(shifts.startsAt, end), gt(shifts.endsAt, start))),
    db.select().from(absences).where(and(eq(absences.ownerId, ownerId), lte(absences.startsOn, date), gte(absences.endsOn, date), ne(absences.kind, "late"))),
    dayBreaks ?? loadBreaks(db, ownerId, date),
  ]);
  const shiftArea = new Map<string, string | null>();
  for (const s of [...shs].sort((a: any, b: any) => a.startsAt - b.startsAt)) if (!shiftArea.has(s.employeeId) || shiftArea.get(s.employeeId) == null) shiftArea.set(s.employeeId, s.workAreaId ?? null);
  const resolved = (brs as any[]).map((b) => ({ employeeId: b.employeeId, startsAt: b.startsAt, endsAt: b.endsAt, workAreaId: b.workAreaId ?? shiftArea.get(b.employeeId) ?? null }));
  return computeBreakDips(areas, shs, resolved, new Set((abs as any[]).map((a) => a.employeeId)), localMinuteOn(date));
}

/** Default area for a break: the employee's first shift area on that date. */
async function inferArea(db: any, ownerId: string, employeeId: string, date: string): Promise<string | null> {
  const { start, end } = dayRange(date);
  const rows = await db.select({ workAreaId: shifts.workAreaId }).from(shifts)
    .where(and(eq(shifts.ownerId, ownerId), eq(shifts.employeeId, employeeId), lt(shifts.startsAt, end), gt(shifts.endsAt, start)))
    .orderBy(asc(shifts.startsAt));
  return rows.find((r: any) => r.workAreaId)?.workAreaId ?? null;
}

async function withName(db: any, row: any) {
  const [e] = await db.select({ name: employees.name }).from(employees).where(eq(employees.id, row.employeeId));
  return breakOut({ ...row, employeeName: e?.name ?? "" });
}

export const breakRoutes: FastifyPluginAsync = async (app) => {
  app.get("/breaks", async (req) => {
    const q = parse(BreakListQuery, req.query);
    const conds: SQL[] = [eq(breaks.ownerId, req.ownerId)];
    if (q.date) conds.push(eq(breaks.date, q.date));
    if (q.from) conds.push(gte(breaks.date, q.from));
    if (q.to) conds.push(lte(breaks.date, q.to));
    if (q.employeeId) conds.push(eq(breaks.employeeId, q.employeeId));
    if (q.workAreaId) conds.push(eq(breaks.workAreaId, q.workAreaId));
    const rows = await app.db.select({
      id: breaks.id, employeeId: breaks.employeeId, date: breaks.date, kind: breaks.kind, startsAt: breaks.startsAt, endsAt: breaks.endsAt,
      workAreaId: breaks.workAreaId, createdAt: breaks.createdAt, updatedAt: breaks.updatedAt, employeeName: employees.name,
    }).from(breaks).innerJoin(employees, eq(employees.id, breaks.employeeId)).where(and(...conds))
      .orderBy(asc(breaks.date), asc(breaks.startsAt), asc(employees.name), asc(breaks.id));
    return { items: rows.map(breakOut), nextCursor: null };
  });

  app.post("/breaks", async (req, reply) => {
    const b = parse(BreakSlotCreate, req.body);
    await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const workAreaId = b.workAreaId !== undefined ? b.workAreaId : await inferArea(app.db, req.ownerId, b.employeeId, b.date);
    const [row] = await app.db.insert(breaks).values({
      ownerId: req.ownerId, employeeId: b.employeeId, date: b.date, kind: b.kind ?? "break", startsAt: b.startsAt, endsAt: b.endsAt, workAreaId,
    }).returning();
    return reply.status(201).send(await withName(app.db, row));
  });

  app.get("/breaks/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const [row] = await app.db.select().from(breaks).where(and(eq(breaks.id, id), eq(breaks.ownerId, req.ownerId)));
    if (!row) throw notFound("Rasten");
    return withName(app.db, row);
  });

  app.patch("/breaks/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(BreakSlotPatch, req.body);
    const [existing] = await app.db.select().from(breaks).where(and(eq(breaks.id, id), eq(breaks.ownerId, req.ownerId)));
    if (!existing) throw notFound("Rasten");
    if (b.employeeId !== undefined) await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    if (b.workAreaId) await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const startsAt = b.startsAt ?? existing.startsAt, endsAt = b.endsAt ?? existing.endsAt;
    if (endsAt <= startsAt) throw unprocessable("Ogiltig tid", { endsAt: "Sluttiden måste vara efter starttiden" });
    const set: Partial<typeof breaks.$inferInsert> = { updatedAt: new Date(), startsAt, endsAt };
    if (b.employeeId !== undefined) set.employeeId = b.employeeId;
    if (b.date !== undefined) set.date = b.date;
    if (b.kind !== undefined) set.kind = b.kind;
    if (b.workAreaId !== undefined) set.workAreaId = b.workAreaId;
    const [row] = await app.db.update(breaks).set(set).where(and(eq(breaks.id, id), eq(breaks.ownerId, req.ownerId))).returning();
    return withName(app.db, row);
  });

  app.delete("/breaks/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(breaks).where(and(eq(breaks.id, id), eq(breaks.ownerId, req.ownerId))).returning({ id: breaks.id });
    if (!rows.length) throw notFound("Rasten");
    return reply.status(204).send();
  });
};
