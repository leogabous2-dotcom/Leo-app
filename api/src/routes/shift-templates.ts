import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import { shiftTemplates } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { shiftTemplateOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { IdParams, ShiftTemplateCreate, ShiftTemplatePatch } from "../schemas.js";
import { assertWorkAreaOwned } from "./helpers.js";

const norm = (t: string) => (t.length === 5 ? `${t}:00` : t);

export const shiftTemplateRoutes: FastifyPluginAsync = async (app) => {
  // Small, bounded list: returned in full, still in the { items, nextCursor } list shape.
  app.get("/shift-templates", async (req) => {
    const rows = await app.db.select().from(shiftTemplates).where(eq(shiftTemplates.ownerId, req.ownerId))
      .orderBy(asc(shiftTemplates.startTime), asc(shiftTemplates.name));
    return { items: rows.map(shiftTemplateOut), nextCursor: null };
  });

  app.post("/shift-templates", async (req, reply) => {
    const b = parse(ShiftTemplateCreate, req.body);
    await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const [row] = await app.db.insert(shiftTemplates).values({
      ownerId: req.ownerId, name: b.name, startTime: norm(b.startTime), endTime: norm(b.endTime), location: b.location ?? null,
      workAreaId: b.workAreaId ?? null,
    }).returning();
    return reply.status(201).send(shiftTemplateOut(row));
  });

  app.patch("/shift-templates/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ShiftTemplatePatch, req.body);
    const where = and(eq(shiftTemplates.id, id), eq(shiftTemplates.ownerId, req.ownerId));
    const [existing] = await app.db.select().from(shiftTemplates).where(where);
    if (!existing) throw notFound("Skiftmallen");
    const set: Partial<typeof shiftTemplates.$inferInsert> = {};
    if (b.name !== undefined) set.name = b.name;
    if (b.startTime !== undefined) set.startTime = norm(b.startTime);
    if (b.endTime !== undefined) set.endTime = norm(b.endTime);
    if (b.location !== undefined) set.location = b.location;
    if (b.workAreaId !== undefined) {
      await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
      set.workAreaId = b.workAreaId;
    }
    if (!Object.keys(set).length) return shiftTemplateOut(existing);
    const [row] = await app.db.update(shiftTemplates).set(set).where(where).returning();
    return shiftTemplateOut(row);
  });

  app.delete("/shift-templates/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(shiftTemplates)
      .where(and(eq(shiftTemplates.id, id), eq(shiftTemplates.ownerId, req.ownerId))).returning({ id: shiftTemplates.id });
    if (!rows.length) throw notFound("Skiftmallen");
    return reply.status(204).send();
  });
};
