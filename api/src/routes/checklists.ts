import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { checklistCompletions, checklistItems, checklists } from "../db/schema.js";
import type { DbOrTx } from "../db/client.js";
import { conflict, notFound } from "../lib/errors.js";
import { localDate } from "../lib/time.js";
import { checklistItemOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import {
  ChecklistCompletionPut, ChecklistCreate, ChecklistItemCreate, ChecklistItemPatch, ChecklistListQuery, ChecklistPatch, IdParams,
} from "../schemas.js";

const dupName = () => conflict("Det finns redan en checklista med det namnet", "checklist_name_taken");
function isUniqueViolation(err: unknown): boolean {
  for (let e: any = err; e; e = e.cause) if (e.code === "23505") return true;
  return false;
}

/** Checklists with their items and, for a date, each item's completion. Inactive items only when withInactive. */
export async function loadChecklists(db: DbOrTx, ownerId: string, opts: { date?: string; includeArchived?: boolean; withInactive?: boolean }) {
  const conds = [eq(checklists.ownerId, ownerId)];
  if (!opts.includeArchived) conds.push(eq(checklists.archived, false));
  const lists = await db.select().from(checklists).where(and(...conds))
    .orderBy(asc(checklists.sortOrder), asc(sql`lower(${checklists.name})`), asc(checklists.id));
  if (!lists.length) return [];
  const itemConds = [inArray(checklistItems.checklistId, lists.map((l) => l.id))];
  if (!opts.withInactive) itemConds.push(eq(checklistItems.active, true));
  const items = await db.select().from(checklistItems).where(and(...itemConds))
    .orderBy(asc(checklistItems.sortOrder), asc(checklistItems.label), asc(checklistItems.id));
  const done = new Set<string>();
  if (opts.date && items.length) {
    const rows = await db.select({ itemId: checklistCompletions.itemId }).from(checklistCompletions)
      .where(and(eq(checklistCompletions.ownerId, ownerId), eq(checklistCompletions.completedOn, opts.date),
        inArray(checklistCompletions.itemId, items.map((i) => i.id))));
    for (const r of rows) done.add(r.itemId);
  }
  return lists.map((l) => ({
    id: l.id, name: l.name, sortOrder: l.sortOrder, archived: l.archived, createdAt: l.createdAt.toISOString(),
    items: items.filter((i) => i.checklistId === l.id)
      .map((i) => checklistItemOut(opts.date ? { ...i, completed: done.has(i.id) } : i)),
  }));
}

async function oneChecklist(db: DbOrTx, ownerId: string, id: string) {
  const all = await loadChecklists(db, ownerId, { includeArchived: true, withInactive: true });
  return all.find((c) => c.id === id);
}

export const checklistRoutes: FastifyPluginAsync = async (app) => {
  app.get("/checklists", async (req) => {
    const q = parse(ChecklistListQuery, req.query);
    const items = await loadChecklists(app.db, req.ownerId, {
      date: q.date ?? localDate(new Date()), includeArchived: q.includeArchived ?? false,
    });
    return { items, nextCursor: null };
  });

  app.post("/checklists", async (req, reply) => {
    const b = parse(ChecklistCreate, req.body);
    try {
      const id = await app.db.transaction(async (tx) => {
        const [row] = await tx.insert(checklists).values({ ownerId: req.ownerId, name: b.name, sortOrder: b.sortOrder ?? 0 }).returning();
        if (b.items?.length) {
          await tx.insert(checklistItems).values(b.items.map((it, i) => ({ checklistId: row!.id, label: it.label, sortOrder: it.sortOrder ?? i + 1 })));
        }
        return row!.id;
      });
      return reply.status(201).send(await oneChecklist(app.db, req.ownerId, id));
    } catch (err) {
      if (isUniqueViolation(err)) throw dupName();
      throw err;
    }
  });

  app.patch("/checklists/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ChecklistPatch, req.body);
    const where = and(eq(checklists.id, id), eq(checklists.ownerId, req.ownerId));
    const [existing] = await app.db.select().from(checklists).where(where);
    if (!existing) throw notFound("Checklistan");
    const set: Partial<typeof checklists.$inferInsert> = {};
    if (b.name !== undefined) set.name = b.name;
    if (b.sortOrder !== undefined) set.sortOrder = b.sortOrder;
    if (b.archived !== undefined) set.archived = b.archived;
    if (Object.keys(set).length) {
      try {
        await app.db.update(checklists).set(set).where(where);
      } catch (err) {
        if (isUniqueViolation(err)) throw dupName();
        throw err;
      }
    }
    return oneChecklist(app.db, req.ownerId, id);
  });

  // Archive instead of delete when any item has completions (history is kept).
  app.delete("/checklists/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    await app.db.transaction(async (tx) => {
      const where = and(eq(checklists.id, id), eq(checklists.ownerId, req.ownerId));
      const [existing] = await tx.select({ id: checklists.id }).from(checklists).where(where).for("update");
      if (!existing) throw notFound("Checklistan");
      const [used] = await tx.select({ id: checklistCompletions.id }).from(checklistCompletions)
        .innerJoin(checklistItems, eq(checklistItems.id, checklistCompletions.itemId))
        .where(eq(checklistItems.checklistId, id)).limit(1);
      if (used) await tx.update(checklists).set({ archived: true }).where(where);
      else await tx.delete(checklists).where(where);
    });
    return reply.status(204).send();
  });

  app.post("/checklists/:id/items", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ChecklistItemCreate, req.body);
    const [cl] = await app.db.select({ id: checklists.id }).from(checklists)
      .where(and(eq(checklists.id, id), eq(checklists.ownerId, req.ownerId)));
    if (!cl) throw notFound("Checklistan");
    const [item] = await app.db.insert(checklistItems).values({ checklistId: id, label: b.label, sortOrder: b.sortOrder ?? 0 }).returning();
    return reply.status(201).send(checklistItemOut(item));
  });

  const ownedItem = async (ownerId: string, id: string) => {
    const [row] = await app.db.select({ id: checklistItems.id }).from(checklistItems)
      .innerJoin(checklists, eq(checklists.id, checklistItems.checklistId))
      .where(and(eq(checklistItems.id, id), eq(checklists.ownerId, ownerId)));
    if (!row) throw notFound("Checklistepunkten");
  };

  app.patch("/checklist-items/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ChecklistItemPatch, req.body);
    await ownedItem(req.ownerId, id);
    const set: Partial<typeof checklistItems.$inferInsert> = {};
    if (b.label !== undefined) set.label = b.label;
    if (b.sortOrder !== undefined) set.sortOrder = b.sortOrder;
    if (b.active !== undefined) set.active = b.active;
    const [item] = Object.keys(set).length
      ? await app.db.update(checklistItems).set(set).where(eq(checklistItems.id, id)).returning()
      : await app.db.select().from(checklistItems).where(eq(checklistItems.id, id));
    return checklistItemOut(item);
  });

  app.delete("/checklist-items/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    await ownedItem(req.ownerId, id);
    await app.db.delete(checklistItems).where(eq(checklistItems.id, id));
    return reply.status(204).send();
  });

  // Idempotent: completed=true upserts the completion for that date, false removes it.
  app.put("/checklists/completions", async (req) => {
    const b = parse(ChecklistCompletionPut, req.body);
    await ownedItem(req.ownerId, b.itemId);
    if (b.completed) {
      await app.db.insert(checklistCompletions).values({ ownerId: req.ownerId, itemId: b.itemId, completedOn: b.date })
        .onConflictDoNothing();
    } else {
      await app.db.delete(checklistCompletions)
        .where(and(eq(checklistCompletions.itemId, b.itemId), eq(checklistCompletions.completedOn, b.date), eq(checklistCompletions.ownerId, req.ownerId)));
    }
    return { itemId: b.itemId, date: b.date, completed: b.completed };
  });
};
