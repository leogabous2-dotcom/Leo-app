import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import { employees, onboardingItems } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { onboardingOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { IdParams, ItemIdParams, OnboardingItemCreate, OnboardingItemPatch } from "../schemas.js";

/** Default Swedish CS onboarding checklist (introduktion). dueDayOffset = days after start. */
export const DEFAULT_ONBOARDING: { title: string; category: string; dueDayOffset: number }[] = [
  { title: "Välkomstsamtal och rundtur", category: "introduktion", dueDayOffset: 0 },
  { title: "Inloggningar och systemåtkomst", category: "system", dueDayOffset: 0 },
  { title: "Genomgång av sekretess och GDPR", category: "rutiner", dueDayOffset: 1 },
  { title: "Bredvidgång: lyssna på samtal", category: "utbildning", dueDayOffset: 2 },
  { title: "Utbildning i ärendehanteringssystemet", category: "system", dueDayOffset: 3 },
  { title: "Hantera egna ärenden med stöd", category: "utbildning", dueDayOffset: 7 },
  { title: "Genomgång av kvalitetsmål (KPI)", category: "kvalitet", dueDayOffset: 14 },
  { title: "Första uppföljningssamtal / 1:1", category: "uppfoljning", dueDayOffset: 30 },
  { title: "Utvärdering efter introduktionsperioden", category: "uppfoljning", dueDayOffset: 90 },
];

async function assertOwned(db: any, ownerId: string, employeeId: string) {
  const [e] = await db.select({ id: employees.id }).from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.ownerId, ownerId)));
  if (!e) throw notFound("Den anställda");
}

async function listFor(db: any, employeeId: string) {
  const rows: (typeof onboardingItems.$inferSelect)[] = await db.select().from(onboardingItems)
    .where(eq(onboardingItems.employeeId, employeeId))
    .orderBy(asc(onboardingItems.sortOrder), asc(onboardingItems.createdAt), asc(onboardingItems.id));
  const items = rows.map(onboardingOut);
  const completedCount = items.filter((i) => i.completed).length;
  const totalCount = items.length;
  return { items, completedCount, totalCount, percentComplete: totalCount ? Math.round((completedCount / totalCount) * 100) : 0 };
}

async function findItem(db: any, ownerId: string, itemId: string) {
  const [row] = await db.select({ i: onboardingItems }).from(onboardingItems)
    .innerJoin(employees, eq(employees.id, onboardingItems.employeeId))
    .where(and(eq(onboardingItems.id, itemId), eq(employees.ownerId, ownerId)));
  if (!row) throw notFound("Introduktionspunkten");
  return row.i as typeof onboardingItems.$inferSelect;
}

export const onboardingRoutes: FastifyPluginAsync = async (app) => {
  app.get("/employees/:id/onboarding", async (req) => {
    const { id } = parse(IdParams, req.params);
    await assertOwned(app.db, req.ownerId, id);
    return listFor(app.db, id);
  });

  app.post("/employees/:id/onboarding", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(OnboardingItemCreate, req.body);
    await assertOwned(app.db, req.ownerId, id);
    const [row] = await app.db.insert(onboardingItems).values({
      employeeId: id, title: b.title, category: b.category ?? "general", dueDayOffset: b.dueDayOffset ?? null, sortOrder: b.sortOrder ?? 0,
    }).returning();
    return reply.status(201).send(onboardingOut(row));
  });

  // Idempotent: seeds the default checklist only if the employee has no onboarding items.
  app.post("/employees/:id/onboarding/seed", async (req) => {
    const { id } = parse(IdParams, req.params);
    await assertOwned(app.db, req.ownerId, id);
    const seeded = await app.db.transaction(async (tx) => {
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, id)).for("update");
      const existing = await tx.select({ id: onboardingItems.id }).from(onboardingItems).where(eq(onboardingItems.employeeId, id)).limit(1);
      if (existing.length) return 0;
      await tx.insert(onboardingItems).values(DEFAULT_ONBOARDING.map((d, i) => ({ employeeId: id, ...d, sortOrder: i })));
      return DEFAULT_ONBOARDING.length;
    });
    return { seeded, ...(await listFor(app.db, id)) };
  });

  app.patch("/onboarding/:itemId", async (req) => {
    const { itemId } = parse(ItemIdParams, req.params);
    const b = parse(OnboardingItemPatch, req.body);
    const existing = await findItem(app.db, req.ownerId, itemId);
    const set: Partial<typeof onboardingItems.$inferInsert> = { updatedAt: new Date() };
    if (b.title !== undefined) set.title = b.title;
    if (b.category !== undefined) set.category = b.category;
    if (b.dueDayOffset !== undefined) set.dueDayOffset = b.dueDayOffset;
    if (b.sortOrder !== undefined) set.sortOrder = b.sortOrder;
    if (b.completed === true) set.completedAt = existing.completedAt ?? new Date();
    if (b.completed === false) set.completedAt = null;
    const [row] = await app.db.update(onboardingItems).set(set).where(eq(onboardingItems.id, itemId)).returning();
    return onboardingOut(row);
  });

  app.delete("/onboarding/:itemId", async (req, reply) => {
    const { itemId } = parse(ItemIdParams, req.params);
    await findItem(app.db, req.ownerId, itemId);
    await app.db.delete(onboardingItems).where(eq(onboardingItems.id, itemId));
    return reply.status(204).send();
  });
};
