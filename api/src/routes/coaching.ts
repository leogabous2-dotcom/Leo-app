import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { coachingSessions, employees } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { coachingOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { CoachingListQuery, CoachingSessionCreate, CoachingSessionPatch, IdParams } from "../schemas.js";
import { assertEmployeeOwned, assertWorkAreaOwned } from "./helpers.js";

// Coaching sessions are scoped through their employee (employees.owner_id).
async function findOwned(db: any, ownerId: string, id: string) {
  const [row] = await db.select({ c: coachingSessions }).from(coachingSessions)
    .innerJoin(employees, eq(employees.id, coachingSessions.employeeId))
    .where(and(eq(coachingSessions.id, id), eq(employees.ownerId, ownerId)));
  if (!row) throw notFound("Coachingsessionen");
  return row.c as typeof coachingSessions.$inferSelect;
}

export const coachingRoutes: FastifyPluginAsync = async (app) => {
  app.get("/coaching", async (req) => {
    const q = parse(CoachingListQuery, req.query);
    const conds: SQL[] = [eq(employees.ownerId, req.ownerId)];
    if (q.employeeId) conds.push(eq(coachingSessions.employeeId, q.employeeId));
    if (q.from) conds.push(gte(coachingSessions.sessionDate, q.from));
    if (q.to) conds.push(lte(coachingSessions.sessionDate, q.to));
    const rows = await app.db.select({ c: coachingSessions }).from(coachingSessions)
      .innerJoin(employees, eq(employees.id, coachingSessions.employeeId))
      .where(and(...conds))
      .orderBy(desc(coachingSessions.sessionDate), desc(coachingSessions.createdAt), desc(coachingSessions.id));
    return { items: rows.map((r) => coachingOut(r.c)), nextCursor: null };
  });

  app.post("/coaching", async (req, reply) => {
    const b = parse(CoachingSessionCreate, req.body);
    await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const [row] = await app.db.insert(coachingSessions).values({
      employeeId: b.employeeId, sessionDate: b.sessionDate, caseId: b.caseId ?? null, workAreaId: b.workAreaId ?? null,
      qaScore: b.qaScore ?? null, summary: b.summary, strengths: b.strengths ?? null, actionItems: b.actionItems ?? null,
    }).returning();
    return reply.status(201).send(coachingOut(row));
  });

  app.get("/coaching/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    return coachingOut(await findOwned(app.db, req.ownerId, id));
  });

  app.patch("/coaching/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(CoachingSessionPatch, req.body);
    await findOwned(app.db, req.ownerId, id);
    if (b.employeeId !== undefined) await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    if (b.workAreaId) await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const set: Partial<typeof coachingSessions.$inferInsert> = { updatedAt: new Date() };
    for (const k of ["employeeId", "sessionDate", "caseId", "workAreaId", "qaScore", "summary", "strengths", "actionItems"] as const) {
      if (b[k] !== undefined) (set as any)[k] = b[k];
    }
    const [row] = await app.db.update(coachingSessions).set(set).where(eq(coachingSessions.id, id)).returning();
    return coachingOut(row);
  });

  app.delete("/coaching/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    await findOwned(app.db, req.ownerId, id);
    await app.db.delete(coachingSessions).where(eq(coachingSessions.id, id));
    return reply.status(204).send();
  });
};
