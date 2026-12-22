import type { FastifyPluginAsync } from "fastify";
import { and, eq, gte, ilike, lt, or, sql, type SQL } from "drizzle-orm";
import { reminders } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { paginate, withId } from "../lib/pagination.js";
import { reminderOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { IdParams, ReminderCreate, ReminderListQuery, ReminderPatch, ReminderSnooze } from "../schemas.js";
import { nextOccurrence, recordOneOnOne, snoozeUntil } from "../lib/followups.js";
import { assertEmployeeOwned, lowerBound, upperBoundExclusive } from "./helpers.js";

export const reminderRoutes: FastifyPluginAsync = async (app) => {
  app.get("/reminders", async (req) => {
    const q = parse(ReminderListQuery, req.query);
    const conds: SQL[] = [eq(reminders.ownerId, req.ownerId)];
    if (q.done !== undefined) conds.push(eq(reminders.done, q.done));
    if (q.employeeId) conds.push(eq(reminders.employeeId, q.employeeId));
    if (q.tag) conds.push(eq(reminders.tag, q.tag));
    if (q.caseId) conds.push(eq(reminders.caseId, q.caseId));
    if (q.vip !== undefined) conds.push(eq(reminders.vip, q.vip));
    if (q.q) {
      const pat = "%" + q.q.replace(/[\\%_]/g, (m) => "\\" + m) + "%";
      conds.push(or(ilike(reminders.title, pat), ilike(reminders.note, pat), ilike(reminders.caseId, pat))!);
    }
    const from = lowerBound(q.from);
    const to = upperBoundExclusive(q.to);
    if (from) conds.push(gte(reminders.remindAt, from));
    if (to) conds.push(lt(reminders.remindAt, to));
    const page = await paginate<typeof reminders.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(reminders)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(reminders.id, [{ col: reminders.remindAt, dir: "asc", cast: "timestamptz",
        expr: sql`date_trunc('milliseconds', ${reminders.remindAt})`, value: (r) => r.remindAt.toISOString() }]),
      q,
    );
    return { items: page.items.map(reminderOut), nextCursor: page.nextCursor };
  });

  app.post("/reminders", async (req, reply) => {
    const b = parse(ReminderCreate, req.body);
    await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    const [r] = await app.db.insert(reminders).values({
      ownerId: req.ownerId, title: b.title, note: b.note ?? null, remindAt: new Date(b.remindAt),
      employeeId: b.employeeId ?? null, repeat: b.repeat ?? "none", tag: b.tag ?? "general", caseId: b.caseId ?? null, vip: b.vip ?? false,
    }).returning();
    return reply.status(201).send(reminderOut(r));
  });

  app.get("/reminders/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const [r] = await app.db.select().from(reminders).where(and(eq(reminders.id, id), eq(reminders.ownerId, req.ownerId)));
    if (!r) throw notFound("Påminnelsen");
    return reminderOut(r);
  });

  app.patch("/reminders/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ReminderPatch, req.body);
    const where = and(eq(reminders.id, id), eq(reminders.ownerId, req.ownerId));
    return app.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(reminders).where(where).for("update");
      if (!existing) throw notFound("Påminnelsen");
      if (b.employeeId !== undefined) await assertEmployeeOwned(tx, req.ownerId, b.employeeId);
      const set: Partial<typeof reminders.$inferInsert> = { updatedAt: new Date() };
      if (b.title !== undefined) set.title = b.title;
      if (b.note !== undefined) set.note = b.note;
      if (b.remindAt !== undefined) set.remindAt = new Date(b.remindAt);
      if (b.employeeId !== undefined) set.employeeId = b.employeeId;
      if (b.repeat !== undefined) set.repeat = b.repeat;
      if (b.tag !== undefined) set.tag = b.tag;
      if (b.caseId !== undefined) set.caseId = b.caseId;
      if (b.vip !== undefined) set.vip = b.vip;
      const completing = b.done === true && !existing.done;
      if (b.done !== undefined) {
        set.done = b.done;
        // done: true stamps completedAt (kept on repeated "done"); done: false clears it.
        if (b.done) set.completedAt = existing.done ? existing.completedAt : new Date();
        else set.completedAt = null;
      }
      const [r] = await tx.update(reminders).set(set).where(where).returning();
      const row = r!;
      let next: typeof reminders.$inferSelect | null = null;
      // Completing a repeating reminder creates the next occurrence (same wall-clock time in Stockholm).
      if (completing && row.repeat !== "none") {
        const [n] = await tx.insert(reminders).values({
          ownerId: row.ownerId, employeeId: row.employeeId, title: row.title, note: row.note,
          remindAt: nextOccurrence(row.remindAt, row.repeat), done: false, repeat: row.repeat, tag: row.tag, caseId: row.caseId, vip: row.vip,
        }).returning();
        next = n!;
      }
      if (completing && row.tag === "one_on_one") await recordOneOnOne(tx, req.ownerId, row.employeeId);
      return { ...reminderOut(row), nextReminder: next ? reminderOut(next) : null };
    });
  });

  // Snooze: move remindAt and reopen the reminder.
  app.post("/reminders/:id/snooze", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(ReminderSnooze, req.body);
    const remindAt = b.until !== undefined ? new Date(b.until) : snoozeUntil(b.preset!);
    if (Number.isNaN(remindAt.getTime())) throw unprocessable("Ogiltig tidpunkt", { until: "Ogiltig tidpunkt" });
    const [r] = await app.db.update(reminders)
      .set({ remindAt, done: false, completedAt: null, updatedAt: new Date() })
      .where(and(eq(reminders.id, id), eq(reminders.ownerId, req.ownerId))).returning();
    if (!r) throw notFound("Påminnelsen");
    return reminderOut(r);
  });

  app.delete("/reminders/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(reminders)
      .where(and(eq(reminders.id, id), eq(reminders.ownerId, req.ownerId))).returning({ id: reminders.id });
    if (!rows.length) throw notFound("Påminnelsen");
    return reply.status(204).send();
  });
};
