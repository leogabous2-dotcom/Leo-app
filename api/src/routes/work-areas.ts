import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, sql } from "drizzle-orm";
import { shiftTemplates, shifts, workAreas } from "../db/schema.js";
import type { DbOrTx } from "../db/client.js";
import { conflict, notFound } from "../lib/errors.js";
import { workAreaOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { IdParams, WorkAreaCreate, WorkAreaListQuery, WorkAreaPatch } from "../schemas.js";

const dupName = () => conflict("Det finns redan ett arbetsområde med det namnet", "work_area_name_taken");
function isUniqueViolation(err: unknown): boolean {
  for (let e: any = err; e; e = e.cause) if (e.code === "23505") return true;
  return false;
}

async function assertNameFree(db: DbOrTx, ownerId: string, name: string, excludeId?: string) {
  const [hit] = await db.select({ id: workAreas.id }).from(workAreas)
    .where(and(eq(workAreas.ownerId, ownerId), eq(workAreas.name, name)));
  if (hit && hit.id !== excludeId) throw dupName();
}

export const workAreaRoutes: FastifyPluginAsync = async (app) => {
  // Small, bounded list: returned in full, still in the { items, nextCursor } list shape.
  app.get("/work-areas", async (req) => {
    const q = parse(WorkAreaListQuery, req.query);
    const conds = [eq(workAreas.ownerId, req.ownerId)];
    if (!q.includeArchived) conds.push(eq(workAreas.archived, false));
    const rows = await app.db.select().from(workAreas).where(and(...conds))
      .orderBy(asc(workAreas.sortOrder), asc(sql`lower(${workAreas.name})`), asc(workAreas.id));
    return { items: rows.map(workAreaOut), nextCursor: null };
  });

  app.post("/work-areas", async (req, reply) => {
    const b = parse(WorkAreaCreate, req.body);
    await assertNameFree(app.db, req.ownerId, b.name);
    try {
      const [row] = await app.db.insert(workAreas).values({
        ownerId: req.ownerId, name: b.name, color: b.color ?? null, minStaff: b.minStaff ?? 1, sortOrder: b.sortOrder ?? 0,
      }).returning();
      return reply.status(201).send(workAreaOut(row));
    } catch (err) {
      if (isUniqueViolation(err)) throw dupName();
      throw err;
    }
  });

  app.patch("/work-areas/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(WorkAreaPatch, req.body);
    const where = and(eq(workAreas.id, id), eq(workAreas.ownerId, req.ownerId));
    const [existing] = await app.db.select().from(workAreas).where(where);
    if (!existing) throw notFound("Arbetsområdet");
    if (b.name !== undefined && b.name !== existing.name) await assertNameFree(app.db, req.ownerId, b.name, id);
    const set: Partial<typeof workAreas.$inferInsert> = {};
    if (b.name !== undefined) set.name = b.name;
    if (b.color !== undefined) set.color = b.color;
    if (b.minStaff !== undefined) set.minStaff = b.minStaff;
    if (b.sortOrder !== undefined) set.sortOrder = b.sortOrder;
    if (b.archived !== undefined) set.archived = b.archived;
    if (!Object.keys(set).length) return workAreaOut(existing);
    try {
      const [row] = await app.db.update(workAreas).set(set).where(where).returning();
      return workAreaOut(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw dupName();
      throw err;
    }
  });

  // Used by any shift or shift template -> archive (history keeps its area). Otherwise hard-delete
  // (employee links cascade away).
  app.delete("/work-areas/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    await app.db.transaction(async (tx) => {
      const where = and(eq(workAreas.id, id), eq(workAreas.ownerId, req.ownerId));
      const [existing] = await tx.select({ id: workAreas.id }).from(workAreas).where(where).for("update");
      if (!existing) throw notFound("Arbetsområdet");
      const [s] = await tx.select({ id: shifts.id }).from(shifts).where(eq(shifts.workAreaId, id)).limit(1);
      const [t] = s ? [undefined] : await tx.select({ id: shiftTemplates.id }).from(shiftTemplates)
        .where(eq(shiftTemplates.workAreaId, id)).limit(1);
      if (s || t) await tx.update(workAreas).set({ archived: true }).where(where);
      else await tx.delete(workAreas).where(where);
    });
    return reply.status(204).send();
  });
};
