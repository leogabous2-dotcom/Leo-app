import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import { coachingSessions, employees, incidents, notes, reminders, responseTemplates, tasks, workAreas } from "../db/schema.js";
import { incidentsOut } from "./incidents.js";
import { contactTrends, escalationContacts, quickCaptures } from "../db/schema.js";
import { trendOut } from "./contact-trends.js";
import { contactOut } from "./contacts.js";
import { captureOut } from "./quick-captures.js";
import { coachingOut, employeeOut, noteOut, reminderOut, taskOut, templateOut, workAreaOut } from "../lib/serialize.js";
import { parse } from "../app.js";
import { SearchQuery } from "../schemas.js";
import { likePattern } from "./templates.js";
import { employeeExtrasFor, noExtras } from "./team.js";

/**
 * Global search (Sök). Case-insensitive substring match across employees, tasks, reminders,
 * notes, Snabbsvar, work areas and coaching sessions. An empty query returns empty lists.
 */
export const searchRoutes: FastifyPluginAsync = async (app) => {
  app.get("/search", async (req) => {
    const { q, limit } = parse(SearchQuery, req.query);
    const query = q.trim();
    const empty = {
      query, totalCount: 0, employees: [], tasks: [], reminders: [], notes: [], templates: [], workAreas: [], coachingSessions: [], incidents: [], contactTrends: [], escalationContacts: [], quickCaptures: [],
    };
    if (!query) return empty;
    const pat = likePattern(query);
    const owner = req.ownerId;
    const db = app.db;

    const [emps, tks, rems, nts, tpls, was, coach] = await Promise.all([
      db.select().from(employees).where(and(eq(employees.ownerId, owner),
        or(ilike(employees.name, pat), ilike(employees.roleTitle, pat), ilike(employees.email, pat), ilike(employees.phone, pat))))
        .orderBy(desc(employees.active), asc(sql`lower(${employees.name})`)).limit(limit),
      db.select().from(tasks).where(and(eq(tasks.ownerId, owner), or(ilike(tasks.title, pat), ilike(tasks.description, pat))))
        .orderBy(desc(tasks.updatedAt)).limit(limit),
      db.select().from(reminders).where(and(eq(reminders.ownerId, owner),
        or(ilike(reminders.title, pat), ilike(reminders.note, pat), ilike(reminders.caseId, pat))))
        .orderBy(desc(reminders.remindAt)).limit(limit),
      db.select().from(notes).where(and(eq(notes.ownerId, owner), or(ilike(notes.title, pat), ilike(notes.body, pat))))
        .orderBy(desc(notes.updatedAt)).limit(limit),
      db.select().from(responseTemplates).where(and(eq(responseTemplates.ownerId, owner),
        or(ilike(responseTemplates.title, pat), ilike(responseTemplates.body, pat), ilike(responseTemplates.category, pat))))
        .orderBy(desc(responseTemplates.usageCount), asc(responseTemplates.sortOrder)).limit(limit),
      db.select().from(workAreas).where(and(eq(workAreas.ownerId, owner), ilike(workAreas.name, pat)))
        .orderBy(asc(workAreas.archived), asc(workAreas.sortOrder), asc(sql`lower(${workAreas.name})`)).limit(limit),
      db.select({ c: coachingSessions }).from(coachingSessions)
        .innerJoin(employees, eq(employees.id, coachingSessions.employeeId))
        .where(and(eq(employees.ownerId, owner), or(
          ilike(coachingSessions.summary, pat), ilike(coachingSessions.strengths, pat),
          ilike(coachingSessions.actionItems, pat), ilike(coachingSessions.caseId, pat), ilike(employees.name, pat))))
        .orderBy(desc(coachingSessions.sessionDate), desc(coachingSessions.createdAt)).limit(limit),
    ]);
    const incs = await db.select().from(incidents).where(and(eq(incidents.ownerId, owner),
      or(ilike(incidents.title, pat), ilike(incidents.workaround, pat), ilike(incidents.ticketId, pat))))
      .orderBy(desc(incidents.startedAt)).limit(limit);
    const [trends, contacts, captures] = await Promise.all([
      db.select().from(contactTrends).where(and(eq(contactTrends.ownerId, owner), ilike(contactTrends.label, pat)))
        .orderBy(asc(contactTrends.archived), asc(contactTrends.sortOrder)).limit(limit),
      db.select().from(escalationContacts).where(and(eq(escalationContacts.ownerId, owner),
        or(ilike(escalationContacts.name, pat), ilike(escalationContacts.area, pat), ilike(escalationContacts.contact, pat), ilike(escalationContacts.notes, pat))))
        .orderBy(asc(escalationContacts.sortOrder)).limit(limit),
      db.select().from(quickCaptures).where(and(eq(quickCaptures.ownerId, owner), ilike(quickCaptures.text, pat)))
        .orderBy(desc(quickCaptures.createdAt)).limit(limit),
    ]);
    const wa = await employeeExtrasFor(db, emps.map((e) => e.id));
    const out = {
      query,
      employees: emps.map((e) => employeeOut({ ...e, ...(wa.get(e.id) ?? noExtras) })),
      tasks: tks.map(taskOut),
      reminders: rems.map(reminderOut),
      notes: nts.map(noteOut),
      templates: tpls.map(templateOut),
      workAreas: was.map(workAreaOut),
      coachingSessions: coach.map((r) => coachingOut(r.c)),
      incidents: await incidentsOut(db, incs),
      contactTrends: trends.map(trendOut),
      escalationContacts: contacts.map(contactOut),
      quickCaptures: captures.map(captureOut),
    };
    const totalCount = out.employees.length + out.tasks.length + out.reminders.length + out.notes.length
      + out.templates.length + out.workAreas.length + out.coachingSessions.length + out.incidents.length
      + out.contactTrends.length + out.escalationContacts.length + out.quickCaptures.length;
    return { ...out, totalCount };
  });
};
