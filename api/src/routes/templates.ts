import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { responseTemplates } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { templateOut } from "../lib/serialize.js";
import { seedDefaultTemplates } from "../lib/templates-seed.js";
import { parse } from "../app.js";
import { IdParams, ResponseTemplateCreate, ResponseTemplateListQuery, ResponseTemplatePatch } from "../schemas.js";

export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%`;

export const templateRoutes: FastifyPluginAsync = async (app) => {
  app.get("/templates", async (req) => {
    const q = parse(ResponseTemplateListQuery, req.query);
    const conds: SQL[] = [eq(responseTemplates.ownerId, req.ownerId)];
    if (q.category) conds.push(eq(responseTemplates.category, q.category));
    if (q.q) {
      const pat = likePattern(q.q);
      conds.push(or(ilike(responseTemplates.title, pat), ilike(responseTemplates.body, pat), ilike(responseTemplates.category, pat))!);
    }
    const rows = await app.db.select().from(responseTemplates).where(and(...conds))
      .orderBy(asc(responseTemplates.sortOrder), asc(sql`lower(${responseTemplates.title})`), asc(responseTemplates.id));
    return { items: rows.map(templateOut), nextCursor: null };
  });

  app.post("/templates", async (req, reply) => {
    const b = parse(ResponseTemplateCreate, req.body);
    const [row] = await app.db.insert(responseTemplates).values({
      ownerId: req.ownerId, title: b.title, body: b.body, category: b.category ?? "general", sortOrder: b.sortOrder ?? 0,
    }).returning();
    return reply.status(201).send(templateOut(row));
  });

  // Idempotent: adds the 4 default Swedish Snabbsvar only if the owner has none.
  app.post("/templates/seed", async (req) => {
    const seeded = await app.db.transaction((tx) => seedDefaultTemplates(tx, req.ownerId));
    const rows = await app.db.select().from(responseTemplates).where(eq(responseTemplates.ownerId, req.ownerId))
      .orderBy(asc(responseTemplates.sortOrder), asc(sql`lower(${responseTemplates.title})`), asc(responseTemplates.id));
    return { seeded, items: rows.map(templateOut) };
  });

  app.patch("/templates/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ResponseTemplatePatch, req.body);
    const set: Partial<typeof responseTemplates.$inferInsert> = { updatedAt: new Date() };
    if (b.title !== undefined) set.title = b.title;
    if (b.body !== undefined) set.body = b.body;
    if (b.category !== undefined) set.category = b.category;
    if (b.sortOrder !== undefined) set.sortOrder = b.sortOrder;
    const [row] = await app.db.update(responseTemplates).set(set)
      .where(and(eq(responseTemplates.id, id), eq(responseTemplates.ownerId, req.ownerId))).returning();
    if (!row) throw notFound("Snabbsvaret");
    return templateOut(row);
  });

  app.delete("/templates/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(responseTemplates)
      .where(and(eq(responseTemplates.id, id), eq(responseTemplates.ownerId, req.ownerId))).returning({ id: responseTemplates.id });
    if (!rows.length) throw notFound("Snabbsvaret");
    return reply.status(204).send();
  });

  app.post("/templates/:id/use", async (req) => {
    const { id } = parse(IdParams, req.params);
    const [row] = await app.db.update(responseTemplates)
      .set({ usageCount: sql`${responseTemplates.usageCount} + 1`, lastUsedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(responseTemplates.id, id), eq(responseTemplates.ownerId, req.ownerId))).returning();
    if (!row) throw notFound("Snabbsvaret");
    return templateOut(row);
  });
};
