import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { contactTrendCounts, contactTrends } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { addDays } from "../lib/time.js";
import { isoWeekOf, mondayOf, currentMonday } from "../lib/week.js";
import { parse } from "../app.js";
import {
  ContactTrendCreate, ContactTrendIncrement, ContactTrendListQuery, ContactTrendPatch, ContactTrendReset, ContactTrendTopQuery, IdParams,
} from "../schemas.js";
import { assertWorkAreaOwned } from "./helpers.js";

type Trend = typeof contactTrends.$inferSelect;
export const trendOut = (t: Trend) => ({
  id: t.id, label: t.label, workAreaId: t.workAreaId ?? null, archived: t.archived, sortOrder: t.sortOrder,
  createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString(),
});

async function findOwned(db: any, ownerId: string, id: string): Promise<Trend> {
  const [t] = await db.select().from(contactTrends).where(and(eq(contactTrends.id, id), eq(contactTrends.ownerId, ownerId)));
  if (!t) throw notFound("Kundtrenden");
  return t;
}

/** Trends with counts for the ISO week starting weekStart (a Monday) and the week before. */
export async function trendsForWeek(db: any, ownerId: string, weekStart: string, includeArchived = false) {
  const prev = addDays(weekStart, -7);
  const conds = [eq(contactTrends.ownerId, ownerId)];
  if (!includeArchived) conds.push(eq(contactTrends.archived, false));
  const trends: Trend[] = await db.select().from(contactTrends).where(and(...conds))
    .orderBy(asc(contactTrends.sortOrder), asc(sql`lower(${contactTrends.label})`), asc(contactTrends.id));
  const ids = trends.map((t) => t.id);
  const counts: { trendId: string; weekStart: string; count: number }[] = ids.length
    ? await db.select().from(contactTrendCounts).where(and(inArray(contactTrendCounts.trendId, ids), inArray(contactTrendCounts.weekStart, [weekStart, prev])))
    : [];
  const key = (id: string, w: string) => id + "|" + w;
  const m = new Map(counts.map((c) => [key(c.trendId, c.weekStart), c.count]));
  return trends.map((t) => {
    const count = m.get(key(t.id, weekStart)) ?? 0;
    const previousCount = m.get(key(t.id, prev)) ?? 0;
    return { ...trendOut(t), count, previousCount, delta: count - previousCount };
  });
}

async function weekItem(db: any, ownerId: string, id: string, weekStart: string) {
  const all = await trendsForWeek(db, ownerId, weekStart, true);
  return all.find((t: any) => t.id === id);
}

export const contactTrendRoutes: FastifyPluginAsync = async (app) => {
  app.get("/contact-trends", async (req) => {
    const q = parse(ContactTrendListQuery, req.query);
    const weekStart = q.weekStart ? mondayOf(q.weekStart) : currentMonday();
    const items = await trendsForWeek(app.db, req.ownerId, weekStart, q.includeArchived ?? false);
    return { weekStart, previousWeekStart: addDays(weekStart, -7), ...isoWeekOf(weekStart), items, total: items.reduce((a: number, t: any) => a + t.count, 0) };
  });

  // Top reasons of a week (Veckorapport uses the top 3).
  app.get("/contact-trends/top", async (req) => {
    const q = parse(ContactTrendTopQuery, req.query);
    const weekStart = q.weekStart ? mondayOf(q.weekStart) : currentMonday();
    const items = (await trendsForWeek(app.db, req.ownerId, weekStart, true)).filter((t: any) => t.count > 0)
      .sort((a: any, b: any) => b.count - a.count || a.label.localeCompare(b.label, "sv")).slice(0, q.limit);
    return { weekStart, items: items.map((t: any) => ({ id: t.id, label: t.label, count: t.count })) };
  });

  // Nollställ veckan: sets that week's counts to 0 (history of other weeks is kept).
  app.post("/contact-trends/reset-week", async (req) => {
    const b = parse(ContactTrendReset, req.body ?? {});
    const weekStart = b.weekStart ? mondayOf(b.weekStart) : currentMonday();
    const ids = (await app.db.select({ id: contactTrends.id }).from(contactTrends).where(eq(contactTrends.ownerId, req.ownerId))).map((r) => r.id);
    let reset = 0;
    if (ids.length) {
      const rows = await app.db.update(contactTrendCounts).set({ count: 0 })
        .where(and(inArray(contactTrendCounts.trendId, ids), eq(contactTrendCounts.weekStart, weekStart))).returning({ id: contactTrendCounts.trendId });
      reset = rows.length;
    }
    return { weekStart, reset };
  });

  app.post("/contact-trends", async (req, reply) => {
    const b = parse(ContactTrendCreate, req.body);
    await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const [t] = await app.db.insert(contactTrends).values({
      ownerId: req.ownerId, label: b.label, workAreaId: b.workAreaId ?? null, sortOrder: b.sortOrder ?? 0,
    }).returning();
    return reply.status(201).send(trendOut(t!));
  });

  app.patch("/contact-trends/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ContactTrendPatch, req.body);
    await findOwned(app.db, req.ownerId, id);
    if (b.workAreaId) await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const set: Partial<typeof contactTrends.$inferInsert> = { updatedAt: new Date() };
    if (b.label !== undefined) set.label = b.label;
    if (b.workAreaId !== undefined) set.workAreaId = b.workAreaId;
    if (b.sortOrder !== undefined) set.sortOrder = b.sortOrder;
    if (b.archived !== undefined) set.archived = b.archived;
    const [t] = await app.db.update(contactTrends).set(set).where(eq(contactTrends.id, id)).returning();
    return trendOut(t!);
  });

  app.delete("/contact-trends/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(contactTrends).where(and(eq(contactTrends.id, id), eq(contactTrends.ownerId, req.ownerId))).returning({ id: contactTrends.id });
    if (!rows.length) throw notFound("Kundtrenden");
    return reply.status(204).send();
  });

  // +1 (or delta) for an ISO week. Count never goes below 0.
  app.post("/contact-trends/:id/increment", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ContactTrendIncrement, req.body ?? {});
    await findOwned(app.db, req.ownerId, id);
    const weekStart = b.weekStart ? mondayOf(b.weekStart) : currentMonday();
    const delta = b.delta ?? 1;
    await app.db.insert(contactTrendCounts).values({ trendId: id, weekStart, count: Math.max(0, delta) })
      .onConflictDoUpdate({
        target: [contactTrendCounts.trendId, contactTrendCounts.weekStart],
        set: { count: sql`greatest(0, ${contactTrendCounts.count} + ${delta})` },
      });
    return weekItem(app.db, req.ownerId, id, weekStart);
  });
};
