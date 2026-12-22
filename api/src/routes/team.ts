import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, gt, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import { absences, employeeLanguages, employeeWorkAreas, employees, notes, reminders, shifts, tasks, workAreas } from "../db/schema.js";
import { conflict, notFound, unprocessable } from "../lib/errors.js";
import { paginate, withId } from "../lib/pagination.js";
import { absenceOut, employeeOut, noteOut, reminderOut, shiftOut, taskOut, workAreaBrief } from "../lib/serialize.js";
import { parse } from "../app.js";
import { EmployeeCreate, EmployeeListQuery, EmployeePatch, IdParams, ShiftCreate, ShiftListQuery, ShiftPatch } from "../schemas.js";
import { assertEmployeeOwned, assertWorkAreaOwned, lowerBound, upperBoundExclusive, validateWorkAreaIds } from "./helpers.js";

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
    const wa = await employeeExtrasFor(app.db, page.items.map((e) => e.id));
    return { items: page.items.map((e) => employeeOut({ ...e, ...(wa.get(e.id) ?? noExtras) })), nextCursor: page.nextCursor };
  });

  app.post("/employees", async (req, reply) => {
    const b = parse(EmployeeCreate, req.body);
    const e = await app.db.transaction(async (tx) => {
      const ids = await validateWorkAreaIds(tx, req.ownerId, b.workAreaIds);
      const [row] = await tx.insert(employees).values({
        ownerId: req.ownerId, name: b.name, roleTitle: b.roleTitle ?? null, phone: b.phone ?? null,
        email: b.email ?? null, startedOn: b.startedOn ?? null, birthday: b.birthday ?? null, startDate: b.startDate ?? null,
        ...(b.lastOneOnOneOn !== undefined ? { lastOneOnOneOn: b.lastOneOnOneOn } : {}),
        ...(b.oneOnOneIntervalDays !== undefined ? { oneOnOneIntervalDays: b.oneOnOneIntervalDays } : {}),
      }).returning();
      if (b.skillLevels !== undefined) {
        await validateWorkAreaIds(tx, req.ownerId, b.skillLevels.map((l: any) => l.workAreaId));
        await replaceSkillLevels(tx, row!.id, b.skillLevels);
      } else if (ids) await replaceWorkAreas(tx, row!.id, ids);
      if (b.languageLevels !== undefined) await replaceLanguages(tx, row!.id, b.languageLevels);
      const wa = await employeeExtrasFor(tx, [row!.id]);
      return { ...row!, ...(wa.get(row!.id) ?? noExtras) };
    });
    return reply.status(201).send(employeeOut(e));
  });

  app.get("/employees/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const e = await findEmployee(app.db, req.ownerId, id);
    const now = new Date();
    const [upcoming, open, latest, upcomingRem, recentAbs] = await Promise.all([
      app.db.select().from(shifts)
        .where(and(eq(shifts.ownerId, req.ownerId), eq(shifts.employeeId, id), gt(shifts.endsAt, now)))
        .orderBy(asc(shifts.startsAt)).limit(50),
      app.db.select().from(tasks)
        .where(and(eq(tasks.ownerId, req.ownerId), eq(tasks.assigneeId, id), ne(tasks.status, "done")))
        .orderBy(sql`${tasks.dueAt} asc nulls last`, asc(tasks.createdAt)).limit(100),
      app.db.select().from(notes)
        .where(and(eq(notes.ownerId, req.ownerId), eq(notes.employeeId, id)))
        .orderBy(desc(notes.pinned), desc(notes.updatedAt)).limit(20),
      app.db.select().from(reminders)
        .where(and(eq(reminders.ownerId, req.ownerId), eq(reminders.employeeId, id), eq(reminders.done, false)))
        .orderBy(asc(reminders.remindAt)).limit(50),
      app.db.select().from(absences)
        .where(and(eq(absences.ownerId, req.ownerId), eq(absences.employeeId, id)))
        .orderBy(desc(absences.startsOn), desc(absences.createdAt)).limit(10),
    ]);
    const areas = await app.db.select({ id: workAreas.id, name: workAreas.name, color: workAreas.color })
      .from(employeeWorkAreas).innerJoin(workAreas, eq(workAreas.id, employeeWorkAreas.workAreaId))
      .where(eq(employeeWorkAreas.employeeId, id))
      .orderBy(asc(workAreas.sortOrder), asc(sql`lower(${workAreas.name})`));
    const extras = (await employeeExtrasFor(app.db, [id])).get(id) ?? noExtras;
    return { ...employeeOut({ ...e, ...extras }), workAreas: areas.map(workAreaBrief), upcomingShifts: upcoming.map(shiftOut), openTasks: open.map(taskOut), latestNotes: latest.map(noteOut), upcomingReminders: upcomingRem.map(reminderOut), recentAbsences: recentAbs.map(absenceOut) };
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
    if (b.birthday !== undefined) set.birthday = b.birthday;
    if (b.startDate !== undefined) set.startDate = b.startDate;
    if (b.lastOneOnOneOn !== undefined) set.lastOneOnOneOn = b.lastOneOnOneOn;
    if (b.oneOnOneIntervalDays !== undefined) set.oneOnOneIntervalDays = b.oneOnOneIntervalDays;
    const e = await app.db.transaction(async (tx) => {
      const ids = await validateWorkAreaIds(tx, req.ownerId, b.workAreaIds);
      const [row] = await tx.update(employees).set(set)
        .where(and(eq(employees.id, id), eq(employees.ownerId, req.ownerId))).returning();
      if (b.skillLevels !== undefined) {
        await validateWorkAreaIds(tx, req.ownerId, b.skillLevels.map((l: any) => l.workAreaId));
        await replaceSkillLevels(tx, id, b.skillLevels);
      } else if (ids) await replaceWorkAreas(tx, id, ids);
      if (b.languageLevels !== undefined) await replaceLanguages(tx, id, b.languageLevels);
      const wa = await employeeExtrasFor(tx, [id]);
      return { ...row!, ...(wa.get(id) ?? noExtras) };
    });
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
    const e = await setActive(false)(id, req.ownerId);
    const wa = await employeeExtrasFor(app.db, [id]);
    return employeeOut({ ...e, ...(wa.get(id) ?? noExtras) });
  });
  app.post("/employees/:id/restore", async (req) => {
    const { id } = parse(IdParams, req.params);
    const e = await setActive(true)(id, req.ownerId);
    const wa = await employeeExtrasFor(app.db, [id]);
    return employeeOut({ ...e, ...(wa.get(id) ?? noExtras) });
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
    if (q.workAreaId) conds.push(eq(shifts.workAreaId, q.workAreaId));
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
      await assertWorkAreaOwned(tx, req.ownerId, b.workAreaId);
      // Serialise writes per employee so concurrent inserts can't both pass the overlap check.
      await tx.execute(sql`select id from employees where id = ${b.employeeId} for update`);
      await assertNoOverlap(tx, req.ownerId, b.employeeId, startsAt, endsAt);
      const [s] = await tx.insert(shifts).values({
        ownerId: req.ownerId, employeeId: b.employeeId, startsAt, endsAt, location: b.location ?? null, note: b.note ?? null,
        workAreaId: b.workAreaId ?? null,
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
      if (b.workAreaId !== undefined) await assertWorkAreaOwned(tx, req.ownerId, b.workAreaId);
      await tx.execute(sql`select id from employees where id = ${employeeId} for update`);
      await assertNoOverlap(tx, req.ownerId, employeeId, startsAt, endsAt, id);
      const set: Partial<typeof shifts.$inferInsert> = { employeeId, startsAt, endsAt };
      if (b.location !== undefined) set.location = b.location;
      if (b.note !== undefined) set.note = b.note;
      if (b.workAreaId !== undefined) set.workAreaId = b.workAreaId;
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

/** employeeId -> work area ids, ordered by the area's sortOrder, name. */
export async function workAreaIdsFor(db: any, employeeIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (!employeeIds.length) return map;
  const rows = await db.select({ employeeId: employeeWorkAreas.employeeId, workAreaId: employeeWorkAreas.workAreaId })
    .from(employeeWorkAreas).innerJoin(workAreas, eq(workAreas.id, employeeWorkAreas.workAreaId))
    .where(inArray(employeeWorkAreas.employeeId, employeeIds))
    .orderBy(asc(workAreas.sortOrder), asc(sql`lower(${workAreas.name})`));
  for (const r of rows) map.set(r.employeeId, [...(map.get(r.employeeId) ?? []), r.workAreaId]);
  return map;
}

async function replaceWorkAreas(db: any, employeeId: string, ids: string[]) {
  // Keep existing skill levels for areas that stay linked; new links default to "certified".
  const prev: { workAreaId: string; level: "certified" | "training" }[] = await db.select({ workAreaId: employeeWorkAreas.workAreaId, level: employeeWorkAreas.level })
    .from(employeeWorkAreas).where(eq(employeeWorkAreas.employeeId, employeeId));
  const levels = new Map(prev.map((p) => [p.workAreaId, p.level]));
  await db.delete(employeeWorkAreas).where(eq(employeeWorkAreas.employeeId, employeeId));
  if (ids.length) await db.insert(employeeWorkAreas).values(ids.map((workAreaId) => ({ employeeId, workAreaId, level: levels.get(workAreaId) ?? "certified" })));
}

export async function replaceSkillLevels(db: any, employeeId: string, levels: { workAreaId: string; level: "certified" | "training" }[]) {
  await db.delete(employeeWorkAreas).where(eq(employeeWorkAreas.employeeId, employeeId));
  const seen = new Map<string, "certified" | "training">();
  for (const l of levels) seen.set(l.workAreaId, l.level);
  if (seen.size) await db.insert(employeeWorkAreas).values([...seen].map(([workAreaId, level]) => ({ employeeId, workAreaId, level })));
}

export async function replaceLanguages(db: any, employeeId: string, langs: { language: string; level: "certified" | "training" }[]) {
  await db.delete(employeeLanguages).where(eq(employeeLanguages.employeeId, employeeId));
  const seen = new Map<string, "certified" | "training">();
  for (const l of langs) seen.set(l.language.trim(), l.level);
  if (seen.size) await db.insert(employeeLanguages).values([...seen].map(([language, level]) => ({ employeeId, language, level })));
}

export interface EmployeeExtras { workAreaIds: string[]; skillLevels: { workAreaId: string; level: string }[]; languageLevels: { language: string; level: string }[] }
/** workAreaIds, skillLevels and languageLevels for each employee. */
export async function employeeExtrasFor(db: any, ids: string[]): Promise<Map<string, EmployeeExtras>> {
  const map = new Map<string, EmployeeExtras>();
  for (const id of ids) map.set(id, { workAreaIds: [], skillLevels: [], languageLevels: [] });
  if (!ids.length) return map;
  const links = await db.select({ employeeId: employeeWorkAreas.employeeId, workAreaId: employeeWorkAreas.workAreaId, level: employeeWorkAreas.level })
    .from(employeeWorkAreas).innerJoin(workAreas, eq(workAreas.id, employeeWorkAreas.workAreaId))
    .where(inArray(employeeWorkAreas.employeeId, ids))
    .orderBy(asc(workAreas.sortOrder), asc(sql`lower(${workAreas.name})`));
  for (const r of links) {
    const x = map.get(r.employeeId)!;
    x.workAreaIds.push(r.workAreaId);
    x.skillLevels.push({ workAreaId: r.workAreaId, level: r.level });
  }
  const langs = await db.select().from(employeeLanguages).where(inArray(employeeLanguages.employeeId, ids))
    .orderBy(asc(sql`lower(${employeeLanguages.language})`));
  for (const l of langs) map.get(l.employeeId)?.languageLevels.push({ language: l.language, level: l.level });
  return map;
}
export const noExtras: EmployeeExtras = { workAreaIds: [], skillLevels: [], languageLevels: [] };
