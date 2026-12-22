import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq, gte, inArray, lte, type SQL } from "drizzle-orm";
import { incidentWorkAreas, incidents, workAreas } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { parse } from "../app.js";
import { IdParams, IncidentCreate, IncidentListQuery, IncidentPatch, IncidentResolve } from "../schemas.js";
import { lowerBound, upperBoundExclusive, validateWorkAreaIds } from "./helpers.js";

const timeFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export type IncidentRow = typeof incidents.$inferSelect;

/** workAreaIds per incident, ordered by the area's sortOrder/name. */
export async function incidentAreasFor(db: any, ids: string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const map = new Map<string, { id: string; name: string }[]>();
  if (!ids.length) return map;
  const rows = await db.select({ incidentId: incidentWorkAreas.incidentId, id: workAreas.id, name: workAreas.name, sortOrder: workAreas.sortOrder })
    .from(incidentWorkAreas).innerJoin(workAreas, eq(workAreas.id, incidentWorkAreas.workAreaId))
    .where(inArray(incidentWorkAreas.incidentId, ids));
  rows.sort((a: any, b: any) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "sv"));
  for (const r of rows) map.set(r.incidentId, [...(map.get(r.incidentId) ?? []), { id: r.id, name: r.name }]);
  return map;
}

/** Swedish team update, per design spec D3.3. */
export function teamUpdateText(i: IncidentRow, areaNames: string[]) {
  let s = "Driftstörning: " + i.title + ". Start " + timeFmt.format(i.startedAt) + ".";
  if (areaNames.length) s += " Påverkar: " + areaNames.join(", ") + ".";
  if (i.workaround) s += " Tillfällig lösning: " + i.workaround + (/[.!?]$/.test(i.workaround.trim()) ? "" : ".");
  if (i.ticketId) s += " Ärende #" + i.ticketId;
  return s;
}

export function incidentOut(i: IncidentRow, areas: { id: string; name: string }[] = []) {
  return {
    id: i.id, title: i.title, startedAt: i.startedAt.toISOString(), resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
    workAreaIds: areas.map((a) => a.id), workaround: i.workaround, ticketId: i.ticketId ?? null,
    active: i.resolvedAt == null,
    durationMinutes: i.resolvedAt ? Math.max(0, Math.round((i.resolvedAt.getTime() - i.startedAt.getTime()) / 60_000)) : null,
    teamUpdateText: teamUpdateText(i, areas.map((a) => a.name)),
    createdAt: i.createdAt.toISOString(), updatedAt: i.updatedAt.toISOString(),
  };
}

export async function incidentsOut(db: any, rows: IncidentRow[]) {
  const areas = await incidentAreasFor(db, rows.map((r) => r.id));
  return rows.map((r) => incidentOut(r, areas.get(r.id) ?? []));
}

async function findOwned(db: any, ownerId: string, id: string): Promise<IncidentRow> {
  const [row] = await db.select().from(incidents).where(and(eq(incidents.id, id), eq(incidents.ownerId, ownerId)));
  if (!row) throw notFound("Driftstörningen");
  return row;
}

async function setAreas(db: any, incidentId: string, ids: string[]) {
  await db.delete(incidentWorkAreas).where(eq(incidentWorkAreas.incidentId, incidentId));
  if (ids.length) await db.insert(incidentWorkAreas).values(ids.map((workAreaId) => ({ incidentId, workAreaId })));
}

function checkTimes(startedAt: Date, resolvedAt: Date | null) {
  if (resolvedAt && resolvedAt < startedAt) throw unprocessable("Ogiltig tid", { resolvedAt: "Avslutstiden kan inte vara före starttiden" });
}

export const incidentRoutes: FastifyPluginAsync = async (app) => {
  app.get("/incidents", async (req) => {
    const q = parse(IncidentListQuery, req.query);
    const conds: SQL[] = [eq(incidents.ownerId, req.ownerId)];
    const from = lowerBound(q.from), to = upperBoundExclusive(q.to);
    if (from) conds.push(gte(incidents.startedAt, from));
    if (to) conds.push(lte(incidents.startedAt, new Date(to.getTime() - 1)));
    let rows: IncidentRow[] = await app.db.select().from(incidents).where(and(...conds))
      .orderBy(desc(incidents.startedAt), desc(incidents.createdAt));
    if (q.status === "active") rows = rows.filter((r) => r.resolvedAt == null);
    if (q.status === "resolved") rows = rows.filter((r) => r.resolvedAt != null);
    let out = await incidentsOut(app.db, rows);
    if (q.workAreaId) out = out.filter((i) => i.workAreaIds.includes(q.workAreaId!));
    return { items: out, nextCursor: null };
  });

  app.post("/incidents", async (req, reply) => {
    const b = parse(IncidentCreate, req.body);
    const ids = (await validateWorkAreaIds(app.db, req.ownerId, b.workAreaIds)) ?? [];
    const startedAt = b.startedAt ? new Date(b.startedAt) : new Date();
    const resolvedAt = b.resolvedAt ? new Date(b.resolvedAt) : null;
    checkTimes(startedAt, resolvedAt);
    const row = await app.db.transaction(async (tx) => {
      const [r] = await tx.insert(incidents).values({
        ownerId: req.ownerId, title: b.title, startedAt, resolvedAt, workaround: b.workaround ?? "", ticketId: b.ticketId ?? null,
      }).returning();
      await setAreas(tx, r!.id, ids);
      return r!;
    });
    return reply.status(201).send((await incidentsOut(app.db, [row]))[0]);
  });

  app.get("/incidents/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    return (await incidentsOut(app.db, [await findOwned(app.db, req.ownerId, id)]))[0];
  });

  app.patch("/incidents/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(IncidentPatch, req.body);
    const existing = await findOwned(app.db, req.ownerId, id);
    const ids = await validateWorkAreaIds(app.db, req.ownerId, b.workAreaIds);
    const startedAt = b.startedAt !== undefined ? new Date(b.startedAt) : existing.startedAt;
    const resolvedAt = b.resolvedAt !== undefined ? (b.resolvedAt ? new Date(b.resolvedAt) : null) : existing.resolvedAt;
    checkTimes(startedAt, resolvedAt);
    const set: Partial<typeof incidents.$inferInsert> = { updatedAt: new Date(), startedAt, resolvedAt };
    if (b.title !== undefined) set.title = b.title;
    if (b.workaround !== undefined) set.workaround = b.workaround;
    if (b.ticketId !== undefined) set.ticketId = b.ticketId;
    const row = await app.db.transaction(async (tx) => {
      const [r] = await tx.update(incidents).set(set).where(eq(incidents.id, id)).returning();
      if (ids) await setAreas(tx, id, ids);
      return r!;
    });
    return (await incidentsOut(app.db, [row]))[0];
  });

  // Avsluta: sets resolvedAt (default now). Idempotent.
  app.post("/incidents/:id/resolve", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(IncidentResolve, req.body ?? {});
    const existing = await findOwned(app.db, req.ownerId, id);
    const resolvedAt = b.resolvedAt ? new Date(b.resolvedAt) : (existing.resolvedAt ?? new Date());
    checkTimes(existing.startedAt, resolvedAt);
    const [row] = await app.db.update(incidents).set({ resolvedAt, updatedAt: new Date() }).where(eq(incidents.id, id)).returning();
    return (await incidentsOut(app.db, [row!]))[0];
  });

  // Återöppna
  app.post("/incidents/:id/reopen", async (req) => {
    const { id } = parse(IdParams, req.params);
    await findOwned(app.db, req.ownerId, id);
    const [row] = await app.db.update(incidents).set({ resolvedAt: null, updatedAt: new Date() }).where(eq(incidents.id, id)).returning();
    return (await incidentsOut(app.db, [row!]))[0];
  });

  app.delete("/incidents/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(incidents).where(and(eq(incidents.id, id), eq(incidents.ownerId, req.ownerId))).returning({ id: incidents.id });
    if (!rows.length) throw notFound("Driftstörningen");
    return reply.status(204).send();
  });
};
