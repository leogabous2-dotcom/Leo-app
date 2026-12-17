import type { FastifyPluginAsync } from "fastify";
import { and, eq, gte, isNull, lt, sql, type SQL } from "drizzle-orm";
import { tasks } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { localDate, zonedDayStart } from "../lib/time.js";
import { paginate, withId } from "../lib/pagination.js";
import { taskOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { IdParams, TaskCreate, TaskListQuery, TaskPatch } from "../schemas.js";
import { assertEmployeeOwned, lowerBound, upperBoundExclusive } from "./helpers.js";

const isDateOnly = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Resolves dueAt/allDay for create and patch.
 * allDay=true: dueAt must be YYYY-MM-DD and is stored as Stockholm midnight of that day.
 * allDay=false: dueAt must be a timestamp.
 */
function resolveDue(
  b: { dueAt?: string | null; allDay?: boolean },
  existing?: { dueAt: Date | null; allDay: boolean },
): { dueAt?: Date | null; allDay?: boolean } {
  const allDay = b.allDay ?? existing?.allDay ?? false;
  if (b.dueAt === null) return { dueAt: null, ...(b.allDay !== undefined ? { allDay } : {}) };
  if (b.dueAt !== undefined) {
    if (allDay) {
      if (!isDateOnly(b.dueAt)) throw unprocessable("dueAt måste vara ÅÅÅÅ-MM-DD när allDay är true", { dueAt: "Förväntade ÅÅÅÅ-MM-DD" });
      return { dueAt: zonedDayStart(b.dueAt), allDay: true };
    }
    if (isDateOnly(b.dueAt)) throw unprocessable("dueAt måste vara en tidsstämpel om inte allDay är true", { dueAt: "Förväntade en ISO 8601-tidsstämpel" });
    return { dueAt: new Date(b.dueAt), allDay: false };
  }
  if (b.allDay !== undefined && existing) {
    if (!existing.dueAt) return { allDay };
    if (allDay) {
      // switching to all-day: snap to Stockholm midnight of the current due date
      return { allDay: true, dueAt: zonedDayStart(localDate(existing.dueAt)) };
    }
    return { allDay: false };
  }
  return b.allDay !== undefined ? { allDay } : {};
}

export async function findTask(app: { db: any }, ownerId: string, id: string) {
  const [t] = await app.db.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.ownerId, ownerId)));
  if (!t) throw notFound("Uppgiften");
  return t;
}

export const taskRoutes: FastifyPluginAsync = async (app) => {
  app.get("/tasks", async (req) => {
    const q = parse(TaskListQuery, req.query);
    const conds: SQL[] = [eq(tasks.ownerId, req.ownerId)];
    if (q.status) conds.push(eq(tasks.status, q.status));
    if (q.assigneeId === "me") conds.push(isNull(tasks.assigneeId));
    else if (q.assigneeId) conds.push(eq(tasks.assigneeId, q.assigneeId));
    const from = lowerBound(q.dueFrom);
    const to = upperBoundExclusive(q.dueTo);
    if (from) conds.push(gte(tasks.dueAt, from));
    if (to) conds.push(lt(tasks.dueAt, to));
    const page = await paginate<typeof tasks.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(tasks)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(tasks.id, [
        { col: tasks.dueAt, dir: "asc", nullable: true, cast: "timestamptz",
          expr: sql`date_trunc('milliseconds', ${tasks.dueAt})`,
          value: (r) => (r.dueAt ? r.dueAt.toISOString() : null) },
        { col: tasks.createdAt, dir: "asc", cast: "timestamptz",
          expr: sql`date_trunc('milliseconds', ${tasks.createdAt})`,
          value: (r) => r.createdAt.toISOString() },
      ]),
      q,
    );
    return { items: page.items.map(taskOut), nextCursor: page.nextCursor };
  });

  app.post("/tasks", async (req, reply) => {
    const b = parse(TaskCreate, req.body);
    await assertEmployeeOwned(app.db, req.ownerId, b.assigneeId, "assigneeId");
    const due = resolveDue(b);
    const [t] = await app.db.insert(tasks).values({
      ownerId: req.ownerId, title: b.title, description: b.description ?? null, priority: b.priority ?? "normal",
      dueAt: due.dueAt ?? null, allDay: due.allDay ?? false, assigneeId: b.assigneeId ?? null,
    }).returning();
    return reply.status(201).send(taskOut(t));
  });

  app.get("/tasks/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    return taskOut(await findTask(app, req.ownerId, id));
  });

  app.patch("/tasks/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(TaskPatch, req.body);
    const existing = await findTask(app, req.ownerId, id);
    if (b.assigneeId !== undefined) await assertEmployeeOwned(app.db, req.ownerId, b.assigneeId, "assigneeId");
    const set: Partial<typeof tasks.$inferInsert> = { updatedAt: new Date() };
    if (b.title !== undefined) set.title = b.title;
    if (b.description !== undefined) set.description = b.description;
    if (b.priority !== undefined) set.priority = b.priority;
    Object.assign(set, resolveDue(b, existing));
    if (b.assigneeId !== undefined) set.assigneeId = b.assigneeId;
    if (b.status !== undefined) {
      set.status = b.status;
      if (b.status === "done") set.completedAt = existing.status === "done" ? existing.completedAt : new Date();
      else set.completedAt = null;
    }
    const [t] = await app.db.update(tasks).set(set)
      .where(and(eq(tasks.id, id), eq(tasks.ownerId, req.ownerId))).returning();
    return taskOut(t);
  });

  app.delete("/tasks/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(tasks).where(and(eq(tasks.id, id), eq(tasks.ownerId, req.ownerId))).returning({ id: tasks.id });
    if (!rows.length) throw notFound("Uppgiften");
    return reply.status(204).send();
  });
};
