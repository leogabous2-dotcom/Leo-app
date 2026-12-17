import type { FastifyPluginAsync } from "fastify";
import { and, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { notes } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { paginate, withId } from "../lib/pagination.js";
import { noteOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { IdParams, NoteCreate, NoteListQuery, NotePatch } from "../schemas.js";
import { assertEmployeeOwned, assertTaskOwned } from "./helpers.js";
import { recordOneOnOne } from "../lib/followups.js";

const bothLinked = () => unprocessable("En anteckning kan kopplas till en anställd eller en uppgift, inte båda", {
  employeeId: "Kan inte anges tillsammans med taskId", taskId: "Kan inte anges tillsammans med employeeId",
}, "note_link_conflict");

export const noteRoutes: FastifyPluginAsync = async (app) => {
  app.get("/notes", async (req) => {
    const q = parse(NoteListQuery, req.query);
    const conds: SQL[] = [eq(notes.ownerId, req.ownerId)];
    if (q.employeeId) conds.push(eq(notes.employeeId, q.employeeId));
    if (q.taskId) conds.push(eq(notes.taskId, q.taskId));
    if (q.pinned !== undefined) conds.push(eq(notes.pinned, q.pinned));
    if (q.tag) conds.push(eq(notes.tag, q.tag));
    if (q.q) {
      const pat = `%${q.q.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
      conds.push(or(ilike(notes.title, pat), ilike(notes.body, pat))!);
    }
    const page = await paginate<typeof notes.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(notes)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(notes.id, [
        { col: notes.pinned, dir: "desc", cast: "boolean", value: (r) => r.pinned },
        { col: notes.updatedAt, dir: "desc", cast: "timestamptz",
          expr: sql`date_trunc('milliseconds', ${notes.updatedAt})`, value: (r) => r.updatedAt.toISOString() },
      ]),
      q,
    );
    return { items: page.items.map(noteOut), nextCursor: page.nextCursor };
  });

  app.post("/notes", async (req, reply) => {
    const b = parse(NoteCreate, req.body);
    if (b.employeeId && b.taskId) throw bothLinked();
    await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    await assertTaskOwned(app.db, req.ownerId, b.taskId);
    const n = await app.db.transaction(async (tx) => {
      const [row] = await tx.insert(notes).values({
        ownerId: req.ownerId, body: b.body, title: b.title ?? null, employeeId: b.employeeId ?? null,
        taskId: b.taskId ?? null, pinned: b.pinned ?? false, tag: b.tag ?? "general",
      }).returning();
      if (row!.tag === "one_on_one") await recordOneOnOne(tx, req.ownerId, row!.employeeId);
      return row!;
    });
    return reply.status(201).send(noteOut(n));
  });

  app.patch("/notes/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(NotePatch, req.body);
    const [existing] = await app.db.select().from(notes).where(and(eq(notes.id, id), eq(notes.ownerId, req.ownerId)));
    if (!existing) throw notFound("Anteckningen");
    const employeeId = b.employeeId !== undefined ? b.employeeId : existing.employeeId;
    const taskId = b.taskId !== undefined ? b.taskId : existing.taskId;
    if (employeeId && taskId) throw bothLinked();
    if (b.employeeId) await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    if (b.taskId) await assertTaskOwned(app.db, req.ownerId, b.taskId);
    const set: Partial<typeof notes.$inferInsert> = { updatedAt: new Date(), employeeId, taskId };
    if (b.body !== undefined) set.body = b.body;
    if (b.title !== undefined) set.title = b.title;
    if (b.pinned !== undefined) set.pinned = b.pinned;
    if (b.tag !== undefined) set.tag = b.tag;
    const [n] = await app.db.update(notes).set(set).where(and(eq(notes.id, id), eq(notes.ownerId, req.ownerId))).returning();
    return noteOut(n);
  });

  app.delete("/notes/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(notes).where(and(eq(notes.id, id), eq(notes.ownerId, req.ownerId))).returning({ id: notes.id });
    if (!rows.length) throw notFound("Anteckningen");
    return reply.status(204).send();
  });
};
