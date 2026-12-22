import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { notes, quickCaptures, reminders, tasks } from "../db/schema.js";
import { notFound, unprocessable } from "../lib/errors.js";
import { addDays, localDate, zonedDayStart } from "../lib/time.js";
import { parse } from "../app.js";
import { IdParams, QuickCaptureConvert, QuickCaptureCreate, QuickCaptureListQuery, QuickCapturePatch } from "../schemas.js";
import { assertEmployeeOwned } from "./helpers.js";

/** Tomorrow 09:00 in Europe/Stockholm (DST-safe). */
function tomorrowAt9(): Date {
  const day = addDays(localDate(new Date()), 1);
  const start = zonedDayStart(day);
  const guess = new Date(start.getTime() + 9 * 3_600_000);
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Stockholm", hourCycle: "h23", hour: "2-digit" }).format(guess));
  return new Date(guess.getTime() + (9 - hour) * 3_600_000);
}

type Capture = typeof quickCaptures.$inferSelect;
export const captureOut = (c: Capture) => ({
  id: c.id, text: c.text, createdAt: c.createdAt.toISOString(), status: c.status,
  convertedTo: c.convertedToType && c.convertedToId ? { type: c.convertedToType as "reminder" | "task" | "note", id: c.convertedToId } : null,
});

async function findOwned(db: any, ownerId: string, id: string): Promise<Capture> {
  const [c] = await db.select().from(quickCaptures).where(and(eq(quickCaptures.id, id), eq(quickCaptures.ownerId, ownerId)));
  if (!c) throw notFound("Snabbfångsten");
  return c;
}

export const quickCaptureRoutes: FastifyPluginAsync = async (app) => {
  app.get("/quick-captures", async (req) => {
    const q = parse(QuickCaptureListQuery, req.query);
    const status = q.status ?? "inbox";
    const conds = [eq(quickCaptures.ownerId, req.ownerId)];
    if (status !== "all") conds.push(eq(quickCaptures.status, status));
    const rows = await app.db.select().from(quickCaptures).where(and(...conds)).orderBy(desc(quickCaptures.createdAt), desc(quickCaptures.id));
    return { items: rows.map(captureOut), nextCursor: null };
  });

  app.post("/quick-captures", async (req, reply) => {
    const b = parse(QuickCaptureCreate, req.body);
    const [c] = await app.db.insert(quickCaptures).values({ ownerId: req.ownerId, text: b.text }).returning();
    return reply.status(201).send(captureOut(c!));
  });

  app.get("/quick-captures/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    return captureOut(await findOwned(app.db, req.ownerId, id));
  });

  app.patch("/quick-captures/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(QuickCapturePatch, req.body);
    const existing = await findOwned(app.db, req.ownerId, id);
    const set: Partial<typeof quickCaptures.$inferInsert> = {};
    if (b.text !== undefined) set.text = b.text;
    if (b.status !== undefined) {
      if (existing.status === "converted") throw unprocessable("Redan omvandlad", { status: "En omvandlad snabbfångst kan inte ändras" });
      set.status = b.status;
    }
    if (!Object.keys(set).length) return captureOut(existing);
    const [c] = await app.db.update(quickCaptures).set(set).where(eq(quickCaptures.id, id)).returning();
    return captureOut(c!);
  });

  // Avfärda
  app.post("/quick-captures/:id/dismiss", async (req) => {
    const { id } = parse(IdParams, req.params);
    const existing = await findOwned(app.db, req.ownerId, id);
    if (existing.status === "converted") throw unprocessable("Redan omvandlad", { status: "En omvandlad snabbfångst kan inte avfärdas" });
    const [c] = await app.db.update(quickCaptures).set({ status: "dismissed" }).where(eq(quickCaptures.id, id)).returning();
    return captureOut(c!);
  });

  // Ångra: back to the inbox
  app.post("/quick-captures/:id/restore", async (req) => {
    const { id } = parse(IdParams, req.params);
    const existing = await findOwned(app.db, req.ownerId, id);
    if (existing.status === "converted") throw unprocessable("Redan omvandlad", { status: "En omvandlad snabbfångst kan inte återställas" });
    const [c] = await app.db.update(quickCaptures).set({ status: "inbox" }).where(eq(quickCaptures.id, id)).returning();
    return captureOut(c!);
  });

  /**
   * Convert to a follow-up (reminder), task or note. Either link an existing item ({ type, id }) that the
   * client created from the capture, or let the server create one from the capture text.
   */
  app.post("/quick-captures/:id/convert", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(QuickCaptureConvert, req.body);
    const existing = await findOwned(app.db, req.ownerId, id);
    if (existing.status === "converted") throw unprocessable("Redan omvandlad", { status: "Snabbfångsten är redan omvandlad" }, "already_converted");
    await assertEmployeeOwned(app.db, req.ownerId, b.employeeId);
    const result = await app.db.transaction(async (tx) => {
      let targetId: string;
      let created: any = null;
      if (b.id) {
        const table = b.type === "reminder" ? reminders : b.type === "task" ? tasks : notes;
        const [row] = await tx.select({ id: table.id }).from(table).where(and(eq(table.id, b.id), eq(table.ownerId, req.ownerId)));
        if (!row) throw unprocessable("Okänt objekt", { id: "Objektet hittades inte" });
        targetId = row.id;
      } else if (b.type === "reminder") {
        const remindAt = b.remindAt ? new Date(b.remindAt) : tomorrowAt9();
        const [r] = await tx.insert(reminders).values({ ownerId: req.ownerId, title: existing.text.slice(0, 300), remindAt, employeeId: b.employeeId ?? null }).returning();
        targetId = r!.id; created = r;
      } else if (b.type === "task") {
        const [t] = await tx.insert(tasks).values({
          ownerId: req.ownerId, title: existing.text.slice(0, 300), assigneeId: b.employeeId ?? null, dueAt: b.dueAt ? new Date(b.dueAt) : null,
        }).returning();
        targetId = t!.id; created = t;
      } else {
        const [n] = await tx.insert(notes).values({ ownerId: req.ownerId, body: existing.text, employeeId: b.employeeId ?? null }).returning();
        targetId = n!.id; created = n;
      }
      const [c] = await tx.update(quickCaptures).set({ status: "converted", convertedToType: b.type, convertedToId: targetId })
        .where(eq(quickCaptures.id, id)).returning();
      return { capture: captureOut(c!), created };
    });
    return result;
  });

  app.delete("/quick-captures/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(quickCaptures).where(and(eq(quickCaptures.id, id), eq(quickCaptures.ownerId, req.ownerId))).returning({ id: quickCaptures.id });
    if (!rows.length) throw notFound("Snabbfångsten");
    return reply.status(204).send();
  });
};
