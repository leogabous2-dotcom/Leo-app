import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gte, isNotNull, isNull, lte, type SQL } from "drizzle-orm";
import { kpiEntries } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { kpiOut } from "../lib/serialize.js";
import { addDays, localDate } from "../lib/time.js";
import { parse } from "../app.js";
import { IdParams, KpiEntryCreate, KpiEntryPatch, KpiListQuery, KpiSummaryQuery } from "../schemas.js";
import { assertEmployeeOwned, assertWorkAreaOwned } from "./helpers.js";

type Scope = "team" | "agent" | undefined;
function scopeConds(owner: string, f: { employeeId?: string; workAreaId?: string; scope?: Scope }): SQL[] {
  const conds: SQL[] = [eq(kpiEntries.ownerId, owner)];
  if (f.employeeId) conds.push(eq(kpiEntries.employeeId, f.employeeId));
  if (f.workAreaId) conds.push(eq(kpiEntries.workAreaId, f.workAreaId));
  if (f.scope === "team") conds.push(isNull(kpiEntries.employeeId));
  if (f.scope === "agent") conds.push(isNotNull(kpiEntries.employeeId));
  return conds;
}

const round = (v: number | null, dp = 2) => (v == null ? null : Math.round(v * 10 ** dp) / 10 ** dp);

export const kpiRoutes: FastifyPluginAsync = async (app) => {
  app.get("/kpis", async (req) => {
    const q = parse(KpiListQuery, req.query);
    const conds = scopeConds(req.ownerId, q);
    if (q.from) conds.push(gte(kpiEntries.entryDate, q.from));
    if (q.to) conds.push(lte(kpiEntries.entryDate, q.to));
    const rows = await app.db.select().from(kpiEntries).where(and(...conds))
      .orderBy(asc(kpiEntries.entryDate), asc(kpiEntries.createdAt), asc(kpiEntries.id));
    return { items: rows.map(kpiOut), nextCursor: null };
  });

  // Registered before /kpis/:id so "summary" is not parsed as an id.
  app.get("/kpis/summary", async (req) => {
    const q = parse(KpiSummaryQuery, req.query);
    const to = q.to ?? localDate(new Date());
    const curFrom = addDays(to, -(q.days - 1));
    const prevTo = addDays(curFrom, -1);
    const prevFrom = addDays(prevTo, -(q.days - 1));
    const base = scopeConds(req.ownerId, q);
    const load = (from: string, end: string) => app.db.select().from(kpiEntries)
      .where(and(...base, gte(kpiEntries.entryDate, from), lte(kpiEntries.entryDate, end)));
    const [cur, prev] = await Promise.all([load(curFrom, to), load(prevFrom, prevTo)]);

    const avg = (rows: typeof cur, key: "csat" | "ahtSeconds" | "fcrPercent" | "volume") => {
      const vals = rows.map((r) => r[key]).filter((v): v is number => v != null);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    };
    const metric = (key: "csat" | "ahtSeconds" | "fcrPercent" | "volume") => {
      const c = avg(cur, key), p = avg(prev, key);
      return { current: round(c), previous: round(p), delta: c == null || p == null ? null : round(c - p) };
    };
    const sum = (rows: typeof cur) => rows.reduce((a, r) => a + (r.volume ?? 0), 0);
    return {
      days: q.days,
      current: { from: curFrom, to, count: cur.length },
      previous: { from: prevFrom, to: prevTo, count: prev.length },
      csat: metric("csat"), ahtSeconds: metric("ahtSeconds"), fcrPercent: metric("fcrPercent"), volume: metric("volume"),
      volumeTotal: { current: sum(cur), previous: sum(prev) },
    };
  });

  app.post("/kpis", async (req, reply) => {
    const b = parse(KpiEntryCreate, req.body);
    await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const [row] = await app.db.insert(kpiEntries).values({
      ownerId: req.ownerId, entryDate: b.entryDate, employeeId: b.employeeId ?? null, workAreaId: b.workAreaId ?? null,
      csat: b.csat ?? null, ahtSeconds: b.ahtSeconds ?? null, fcrPercent: b.fcrPercent ?? null, volume: b.volume ?? null,
      notes: b.notes ?? null,
    }).returning();
    return reply.status(201).send(kpiOut(row));
  });

  app.get("/kpis/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const [row] = await app.db.select().from(kpiEntries).where(and(eq(kpiEntries.id, id), eq(kpiEntries.ownerId, req.ownerId)));
    if (!row) throw notFound("KPI-posten");
    return kpiOut(row);
  });

  app.patch("/kpis/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(KpiEntryPatch, req.body);
    if (b.employeeId) await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    if (b.workAreaId) await assertWorkAreaOwned(app.db, req.ownerId, b.workAreaId);
    const set: Partial<typeof kpiEntries.$inferInsert> = { updatedAt: new Date() };
    for (const k of ["entryDate", "employeeId", "workAreaId", "csat", "ahtSeconds", "fcrPercent", "volume", "notes"] as const) {
      if (b[k] !== undefined) (set as any)[k] = b[k];
    }
    const [row] = await app.db.update(kpiEntries).set(set)
      .where(and(eq(kpiEntries.id, id), eq(kpiEntries.ownerId, req.ownerId))).returning();
    if (!row) throw notFound("KPI-posten");
    return kpiOut(row);
  });

  app.delete("/kpis/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(kpiEntries).where(and(eq(kpiEntries.id, id), eq(kpiEntries.ownerId, req.ownerId)))
      .returning({ id: kpiEntries.id });
    if (!rows.length) throw notFound("KPI-posten");
    return reply.status(204).send();
  });
};
