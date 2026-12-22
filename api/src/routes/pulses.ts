import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gte, lte, type SQL } from "drizzle-orm";
import { teamPulses } from "../db/schema.js";
import { parse } from "../app.js";
import { DateParams, TeamPulseListQuery, TeamPulsePut } from "../schemas.js";

export const pulseOut = (p: typeof teamPulses.$inferSelect) => ({
  id: p.id, date: p.date, mood: p.mood, note: p.note ?? null, updatedAt: p.updatedAt.toISOString(),
});

export const pulseRoutes: FastifyPluginAsync = async (app) => {
  app.get("/team-pulses", async (req) => {
    const q = parse(TeamPulseListQuery, req.query);
    const conds: SQL[] = [eq(teamPulses.ownerId, req.ownerId)];
    if (q.from) conds.push(gte(teamPulses.date, q.from));
    if (q.to) conds.push(lte(teamPulses.date, q.to));
    const rows = await app.db.select().from(teamPulses).where(and(...conds)).orderBy(asc(teamPulses.date));
    return { items: rows.map(pulseOut), nextCursor: null };
  });

  app.get("/team-pulses/:date", async (req) => {
    const { date } = parse(DateParams, req.params);
    const [row] = await app.db.select().from(teamPulses).where(and(eq(teamPulses.ownerId, req.ownerId), eq(teamPulses.date, date)));
    return row ? pulseOut(row) : null;
  });

  // Upsert by date: one pulse per Stockholm date, latest choice wins.
  app.put("/team-pulses/:date", async (req) => {
    const { date } = parse(DateParams, req.params);
    const b = parse(TeamPulsePut, req.body);
    const [row] = await app.db.insert(teamPulses)
      .values({ ownerId: req.ownerId, date, mood: b.mood, note: b.note ?? null })
      .onConflictDoUpdate({
        target: [teamPulses.ownerId, teamPulses.date],
        set: { mood: b.mood, ...(b.note !== undefined ? { note: b.note } : {}), updatedAt: new Date() },
      }).returning();
    return pulseOut(row!);
  });

  // Tap again to clear. Idempotent.
  app.delete("/team-pulses/:date", async (req, reply) => {
    const { date } = parse(DateParams, req.params);
    await app.db.delete(teamPulses).where(and(eq(teamPulses.ownerId, req.ownerId), eq(teamPulses.date, date)));
    return reply.status(204).send();
  });
};
