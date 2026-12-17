import type { FastifyPluginAsync } from "fastify";
import { and, eq, gte, lte, type SQL } from "drizzle-orm";
import { absences, employees } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { paginate, withId } from "../lib/pagination.js";
import { absenceOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { AbsenceCreate, AbsenceListQuery, AbsencePatch, IdParams } from "../schemas.js";
import { assertEmployeeOwned } from "./helpers.js";

const selection = {
  id: absences.id, employeeId: absences.employeeId, kind: absences.kind, startsOn: absences.startsOn, endsOn: absences.endsOn,
  note: absences.note, createdAt: absences.createdAt, employeeName: employees.name,
};

export const absenceRoutes: FastifyPluginAsync = async (app) => {
  // Ordered by startsOn ascending. from/to are dates; an absence matches if it overlaps [from, to].
  app.get("/absences", async (req) => {
    const q = parse(AbsenceListQuery, req.query);
    const conds: SQL[] = [eq(absences.ownerId, req.ownerId)];
    if (q.employeeId) conds.push(eq(absences.employeeId, q.employeeId));
    if (q.from) conds.push(gte(absences.endsOn, q.from));
    if (q.to) conds.push(lte(absences.startsOn, q.to));
    const page = await paginate<any>(
      (where, orderBy, limit) => app.db.select(selection).from(absences)
        .innerJoin(employees, eq(employees.id, absences.employeeId))
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(absences.id, [{ col: absences.startsOn, dir: "asc", cast: "date", value: (r) => r.startsOn }]),
      q,
    );
    return { items: page.items.map(absenceOut), nextCursor: page.nextCursor };
  });

  app.post("/absences", async (req, reply) => {
    const b = parse(AbsenceCreate, req.body);
    await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    const [a] = await app.db.insert(absences).values({
      ownerId: req.ownerId, employeeId: b.employeeId, kind: b.kind, startsOn: b.startsOn, endsOn: b.endsOn, note: b.note ?? null,
    }).returning();
    return reply.status(201).send(absenceOut(a));
  });

  app.patch("/absences/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(AbsencePatch, req.body);
    const where = and(eq(absences.id, id), eq(absences.ownerId, req.ownerId));
    const [existing] = await app.db.select().from(absences).where(where);
    if (!existing) throw notFound("Frånvaron");
    if (b.employeeId !== undefined) await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    const startsOn = b.startsOn ?? existing.startsOn;
    const endsOn = b.endsOn ?? existing.endsOn;
    if (endsOn < startsOn) throw unprocessable("Slutdatum får inte vara före startdatum", { endsOn: "Får inte vara före startdatum" });
    const set: Partial<typeof absences.$inferInsert> = { startsOn, endsOn };
    if (b.employeeId !== undefined) set.employeeId = b.employeeId;
    if (b.kind !== undefined) set.kind = b.kind;
    if (b.note !== undefined) set.note = b.note;
    const [a] = await app.db.update(absences).set(set).where(where).returning();
    return absenceOut(a);
  });

  app.delete("/absences/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(absences).where(and(eq(absences.id, id), eq(absences.ownerId, req.ownerId))).returning({ id: absences.id });
    if (!rows.length) throw notFound("Frånvaron");
    return reply.status(204).send();
  });
};
