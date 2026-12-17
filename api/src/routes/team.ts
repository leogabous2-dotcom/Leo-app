import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, gt, gte, lt, ne, sql, type SQL } from "drizzle-orm";
import { employees, notes, shifts, tasks } from "../db/schema.js";
import { conflict, notFound, unprocessable } from "../lib/errors.js";
import { paginate, withId } from "../lib/pagination.js";
import { employeeOut, noteOut, shiftOut, taskOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { EmployeeCreate, EmployeeListQuery, EmployeePatch, IdParams, ShiftCreate, ShiftListQuery, ShiftPatch } from "../schemas.js";
import { assertEmployeeOwned, lowerBound, upperBoundExclusive } from "./helpers.js";

async function findEmployee(db: any, ownerId: string, id: string) {
  const [e] = await db.select().from(employees).where(and(eq(employees.id, id), eq(employees.ownerId, ownerId)));
  if (!e) throw notFound("Den anställda");
  return e;
}

export const employeeRoutes: FastifyPluginAsync = async (app) => {
  app.get("/employees", async (req) => {
    const q = parse(EmployeeListQuery, req.query);
    const conds: SQL[] = [eq(employees.ownerId, req.ownerId)];
    if (q.active !== undefined) conds.push(eq(employees.active, q.active));
    const page = await paginate<typeof employees.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(employees)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(employees.id, [{ col: employees.name, dir: "asc", cast: "text",
        expr: sql`lower(${employees.name})`, value: (r) => r.name.toLowerCase() }]),
      q,
    );
    return { items: page.items.map(employeeOut), nextCursor: page.nextCursor };
  });

  app.post("/employees", async (req, reply) => {
    const b = parse(EmployeeCreate, req.body);
    const [e] = await app.db.insert(employees).values({
      ownerId: req.ownerId, name: b.name, roleTitle: b.roleTitle ?? null, phone: b.phone ?? null,
      email: b.email ?? null, startedOn: b.startedOn ?? null,
    }).returning();
    return reply.status(201).send(employeeOut(e));
  });

  app.get("/employees/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const e = await findEmployee(app.db, req.ownerId, id);
    const now = new Date();
    const [upcoming, open, latest] = await Promise.all([
      app.db.select().from(shifts)
        .where(and(eq(shifts.ownerId, req.ownerId), eq(shifts.employeeId, id), gt(shifts.endsAt, now)))
        .orderBy(asc(shifts.startsAt)).limit(50),
      app.db.select().from(tasks)
        .where(and(eq(tasks.ownerId, req.ownerId), eq(tasks.assigneeId, id), ne(tasks.status, "done")))
        .orderBy(sql`${tasks.dueAt} asc nulls last`, asc(tasks.createdAt)).limit(100),
      app.db.select().from(notes)
        .where(and(eq(notes.ownerId, req.ownerId), eq(notes.employeeId, id)))
        .orderBy(desc(notes.pinned), desc(notes.updatedAt)).limit(20),
    ]);
    return { ...employeeOut(e), upcomingShifts: upcoming.map(shiftOut), openTasks: open.map(taskOut), latestNotes: latest.map(noteOut) };
  });

  app.patch("/employees/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(EmployeePatch, req.body);
    await findEmployee(app.db, req.ownerId, id);
    const set: Partial<typeof employees.$inferInsert> = { updatedAt: new Date() };
    if (b.name !== undefined) set.name = b.name;
    if (b.roleTitle !== undefined) set.roleTitle = b.roleTitle;
    if (b.phone !== undefined) set.phone = b.phone;
    if (b.email !== undefined) set.email = b.email;
    if (b.startedOn !== undefined) set.startedOn = b.startedOn;
    const [e] = await app.db.update(employees).set(set)
      .where(and(eq(employees.id, id), eq(employees.ownerId, req.ownerId))).returning();
    return employeeOut(e);
  });

  const setActive = (active: boolean) => async (id: string, ownerId: string) => {
    const [e] = await app.db.update(employees).set({ active, updatedAt: new Date() })
      .where(and(eq(employees.id, id), eq(employees.ownerId, ownerId))).returning();
    if (!e) throw notFound("Den anställda");
    return e;
  };

  app.post("/employees/:id/archive", async (req) => {
    const { id } = parse(IdParams, req.params);
    return employeeOut(await setActive(false)(id, req.ownerId));
  });
  app.post("/employees/:id/restore", async (req) => {
    const { id } = parse(IdParams, req.params);
    return employeeOut(await setActive(true)(id, req.ownerId));
  });

  // Soft delete: archive, never remove the row (shifts/notes history is kept).
  app.delete("/employees/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    await setActive(false)(id, req.ownerId);
    return reply.status(204).send();
  });
};

export const shiftRoutes: FastifyPluginAsync = async (app) => {
  app.get("/shifts", async (req) => {
    const q = parse(ShiftListQuery, req.query);
    const conds: SQL[] = [eq(shifts.ownerId, req.ownerId)];
    const from = lowerBound(q.from);
    const to = upperBoundExclusive(q.to);
    if (from) conds.push(gt(shifts.endsAt, from));
    if (to) conds.push(lt(shifts.startsAt, to));
    if (q.employeeId) conds.push(eq(shifts.employeeId, q.employeeId));
    const page = await paginate<typeof shifts.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(shifts)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(shifts.id, [{ col: shifts.startsAt, dir: "asc", cast: "timestamptz",
        expr: sql`date_trunc('milliseconds', ${shifts.startsAt})`, value: (r) => r.startsAt.toISOString() }]),
      q,
    );
    return { items: page.items.map(shiftOut), nextCursor: page.nextCursor };
  });

  app.post("/shifts", async (req, reply) => {
    const b = parse(ShiftCreate, req.body);
    const startsAt = new Date(b.startsAt);
    const endsAt = new Date(b.endsAt);
    if (endsAt <= startsAt) throw unprocessable("endsAt måste vara efter startsAt", { endsAt: "Måste vara efter startsAt" });
    const created = await app.db.transaction(async (tx) => {
      await assertEmployeeOwned(tx, req.ownerId, b.employeeId);
      // Serialise writes per employee so concurrent inserts can't both pass the overlap check.
      await tx.execute(sql`select id from employees where id = ${b.employeeId} for update`);
      await assertNoOverlap(tx, req.ownerId, b.employeeId, startsAt, endsAt);
      const [s] = await tx.insert(shifts).values({
        ownerId: req.ownerId, employeeId: b.employeeId, startsAt, endsAt, location: b.location ?? null, note: b.note ?? null,
      }).returning();
      return s!;
    });
    return reply.status(201).send(shiftOut(created));
  });

  app.patch("/shifts/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ShiftPatch, req.body);
    const updated = await app.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(shifts).where(and(eq(shifts.id, id), eq(shifts.ownerId, req.ownerId)));
      if (!existing) throw notFound("Skiftet");
      const employeeId = b.employeeId ?? existing.employeeId;
      const startsAt = b.startsAt ? new Date(b.startsAt) : existing.startsAt;
      const endsAt = b.endsAt ? new Date(b.endsAt) : existing.endsAt;
      if (endsAt <= startsAt) throw unprocessable("endsAt måste vara efter startsAt", { endsAt: "Måste vara efter startsAt" });
      if (b.employeeId) await assertEmployeeOwned(tx, req.ownerId, b.employeeId);
      await tx.execute(sql`select id from employees where id = ${employeeId} for update`);
      await assertNoOverlap(tx, req.ownerId, employeeId, startsAt, endsAt, id);
      const set: Partial<typeof shifts.$inferInsert> = { employeeId, startsAt, endsAt };
      if (b.location !== undefined) set.location = b.location;
      if (b.note !== undefined) set.note = b.note;
      const [s] = await tx.update(shifts).set(set).where(and(eq(shifts.id, id), eq(shifts.ownerId, req.ownerId))).returning();
      return s!;
    });
    return shiftOut(updated);
  });

  app.delete("/shifts/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(shifts).where(and(eq(shifts.id, id), eq(shifts.ownerId, req.ownerId))).returning({ id: shifts.id });
    if (!rows.length) throw notFound("Skiftet");
    return reply.status(204).send();
  });
};

/** Half-open intervals: back-to-back shifts (one ends when the next starts) do not overlap. */
async function assertNoOverlap(tx: any, ownerId: string, employeeId: string, startsAt: Date, endsAt: Date, excludeId?: string) {
  const conds: SQL[] = [
    eq(shifts.ownerId, ownerId), eq(shifts.employeeId, employeeId),
    lt(shifts.startsAt, endsAt), gt(shifts.endsAt, startsAt),
  ];
  if (excludeId) conds.push(ne(shifts.id, excludeId));
  const [hit] = await tx.select({ id: shifts.id }).from(shifts).where(and(...conds)).limit(1);
  if (hit) throw conflict("Skiftet överlappar ett annat skift för den anställda", "shift_overlap");
}
void gte;
