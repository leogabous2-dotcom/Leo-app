import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { escalationContacts } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { parse } from "../app.js";
import { EscalationContactCreate, EscalationContactListQuery, EscalationContactPatch, IdParams } from "../schemas.js";
import { likePattern } from "./templates.js";

type Contact = typeof escalationContacts.$inferSelect;
export const contactOut = (c: Contact) => ({
  id: c.id, name: c.name, area: c.area, contact: c.contact, notes: c.notes ?? null, sortOrder: c.sortOrder,
  createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
});

export const contactRoutes: FastifyPluginAsync = async (app) => {
  app.get("/escalation-contacts", async (req) => {
    const q = parse(EscalationContactListQuery, req.query);
    const conds: SQL[] = [eq(escalationContacts.ownerId, req.ownerId)];
    if (q.area) conds.push(sql`lower(${escalationContacts.area}) = lower(${q.area})`);
    if (q.q) {
      const pat = likePattern(q.q);
      conds.push(or(ilike(escalationContacts.name, pat), ilike(escalationContacts.area, pat), ilike(escalationContacts.contact, pat), ilike(escalationContacts.notes, pat))!);
    }
    const rows = await app.db.select().from(escalationContacts).where(and(...conds))
      .orderBy(asc(escalationContacts.sortOrder), asc(sql`lower(${escalationContacts.name})`), asc(escalationContacts.id));
    return { items: rows.map(contactOut), nextCursor: null };
  });

  app.post("/escalation-contacts", async (req, reply) => {
    const b = parse(EscalationContactCreate, req.body);
    const [c] = await app.db.insert(escalationContacts).values({
      ownerId: req.ownerId, name: b.name, area: b.area, contact: b.contact, notes: b.notes ?? null, sortOrder: b.sortOrder ?? 0,
    }).returning();
    return reply.status(201).send(contactOut(c!));
  });

  app.get("/escalation-contacts/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const [c] = await app.db.select().from(escalationContacts).where(and(eq(escalationContacts.id, id), eq(escalationContacts.ownerId, req.ownerId)));
    if (!c) throw notFound("Kontakten");
    return contactOut(c);
  });

  app.patch("/escalation-contacts/:id", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(EscalationContactPatch, req.body);
    const set: Partial<typeof escalationContacts.$inferInsert> = { updatedAt: new Date() };
    if (b.name !== undefined) set.name = b.name;
    if (b.area !== undefined) set.area = b.area;
    if (b.contact !== undefined) set.contact = b.contact;
    if (b.notes !== undefined) set.notes = b.notes;
    if (b.sortOrder !== undefined) set.sortOrder = b.sortOrder;
    const [c] = await app.db.update(escalationContacts).set(set)
      .where(and(eq(escalationContacts.id, id), eq(escalationContacts.ownerId, req.ownerId))).returning();
    if (!c) throw notFound("Kontakten");
    return contactOut(c);
  });

  app.delete("/escalation-contacts/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const rows = await app.db.delete(escalationContacts)
      .where(and(eq(escalationContacts.id, id), eq(escalationContacts.ownerId, req.ownerId))).returning({ id: escalationContacts.id });
    if (!rows.length) throw notFound("Kontakten");
    return reply.status(204).send();
  });
};
