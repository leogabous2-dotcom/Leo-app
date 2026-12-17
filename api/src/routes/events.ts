import type { FastifyPluginAsync } from "fastify";
import { and, eq, gt, gte, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { events } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { paginate, withId } from "../lib/pagination.js";
import { eventOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { EventCreate, EventListQuery, EventPatch, IdParams } from "../schemas.js";
import { lowerBound, toDate, upperBoundExclusive } from "./helpers.js";

export const eventRoutes: FastifyPluginAsync = async (app) => {
  app.get("/events", async (req) => {
    const q = parse(EventListQuery, req.query);
    const conds: SQL[] = [eq(events.ownerId, req.ownerId)];
    const from = lowerBound(q.from);
    const to = upperBoundExclusive(q.to);
    // overlap semantics: event ends after `from` (point events: starts at/after from), starts before `to`
    if (from) conds.push(or(gt(events.endsAt, from), and(isNull(events.endsAt), gte(events.startsAt, from)))!);
    if (to) conds.push(lt(events.startsAt, to));
    const page = await paginate<typeof events.$inferSelect>(
      (where, orderBy, limit) => app.db.select().from(events)
        .where(and(...conds, where)).orderBy(...orderBy).limit(limit) as any,
      withId(events.id, [{ col: events.startsAt, dir: "asc", cast: "timestamptz",
        expr: sql`date_trunc('milliseconds', ${events.startsAt})`, value: (r) => r.startsAt.toISOString() }]),
      q,
    );
    return { items: page.items.map(eventOut), nextCursor: page.nextCursor };
  });

  app.post("/events", async (req, reply) => {
    const b = parse(EventCreate, req.body);
    if (b.endsAt && new Date(b.endsAt) < new Date(b.startsAt)) {
      throw unprocessable("endsAt får inte vara före startsAt", { endsAt: "Får inte vara före startsAt" });
    }
    const [e] = await app.db.insert(events).values({
      ownerId: req.ownerId, title: b.title, startsAt: new Date(b.startsAt), endsAt: b.endsAt ? new Date(b.endsAt) : null,
      location: b.location ?? null, description: b.description ?? null,
    }).returning();
    return reply.status(201).send(eventOut(e));
  });

  app.patch("/events/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(EventPatch, req.body);
    const [existing] = await app.db.select().from(events).where(and(eq(events.id, id), eq(events.ownerId, req.ownerId)));
    if (!existing) throw notFound("Händelsen");
    const startsAt = b.startsAt ? new Date(b.startsAt) : existing.startsAt;
    const endsAt = b.endsAt !== undefined ? (toDate(b.endsAt) as Date | null) : existing.endsAt;
    if (endsAt && endsAt < startsAt) throw unprocessable("endsAt får inte vara före startsAt", { endsAt: "Får inte vara före startsAt" });
    const set: Partial<typeof events.$inferInsert> = { startsAt, endsAt };
    if (b.title !== undefined) set.title = b.title;
    if (b.location !== undefined) set.location = b.location;
    if (b.description !== undefined) set.description = b.description;
    const [e] = await app.db.update(events).set(set).where(and(eq(events.id, id), eq(events.ownerId, req.ownerId))).returning();
    return eventOut(e);
  });

  app.delete("/events/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(events).where(and(eq(events.id, id), eq(events.ownerId, req.ownerId))).returning({ id: events.id });
    if (!rows.length) throw notFound("Händelsen");
    return reply.status(204).send();
  });
};
