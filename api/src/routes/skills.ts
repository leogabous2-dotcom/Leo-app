import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, gt, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { absences, employeeLanguages, employeeWorkAreas, employees, shifts, workAreas } from "../db/schema.js";
import { notFound } from "../lib/errors.js";
import { dayRange, localDate } from "../lib/time.js";
import { parse } from "../app.js";
import { CoverageQuery, EmployeeSkillsPut, IdParams, SkillsMatrixQuery } from "../schemas.js";
import { validateWorkAreaIds } from "./helpers.js";
import { employeeExtrasFor, noExtras, replaceLanguages, replaceSkillLevels } from "./team.js";
import { employeeOut } from "../lib/serialize.js";

type Level = "certified" | "training";

export const skillsRoutes: FastifyPluginAsync = async (app) => {
  // Kompetensmatris: rows = active employees, columns = active work areas + languages.
  app.get("/skills/matrix", async (req) => {
    const q = parse(SkillsMatrixQuery, req.query);
    if (q.workAreaId) await validateWorkAreaIds(app.db, req.ownerId, [q.workAreaId]);
    const areaConds = [eq(workAreas.ownerId, req.ownerId), eq(workAreas.archived, false)];
    if (q.workAreaId) areaConds.push(eq(workAreas.id, q.workAreaId));
    const areas = await app.db.select().from(workAreas).where(and(...areaConds))
      .orderBy(asc(workAreas.sortOrder), asc(sql`lower(${workAreas.name})`), asc(workAreas.id));
    const empConds = [eq(employees.ownerId, req.ownerId)];
    if (!q.includeInactive) empConds.push(eq(employees.active, true));
    const emps = await app.db.select().from(employees).where(and(...empConds))
      .orderBy(asc(sql`lower(${employees.name})`), asc(employees.id));
    const ids = emps.map((e) => e.id);
    const links = ids.length ? await app.db.select().from(employeeWorkAreas).where(inArray(employeeWorkAreas.employeeId, ids)) : [];
    const langs = ids.length ? await app.db.select().from(employeeLanguages).where(inArray(employeeLanguages.employeeId, ids)) : [];
    const levelOf = new Map(links.map((l) => [l.employeeId + "|" + l.workAreaId, l.level as Level]));
    let rows = emps.map((e) => ({
      id: e.id, name: e.name, active: e.active,
      skills: areas.map((w) => ({ workAreaId: w.id, level: levelOf.get(e.id + "|" + w.id) ?? null })),
      languages: langs.filter((l) => l.employeeId === e.id).map((l) => ({ language: l.language, level: l.level as Level }))
        .sort((a, b) => a.language.localeCompare(b.language, "sv")),
    }));
    if (q.certifiedOnly) rows = rows.filter((r) => r.skills.some((s) => s.level === "certified"));
    const shown = new Set(rows.map((r) => r.id));
    const languages = [...new Set(langs.filter((l) => shown.has(l.employeeId)).map((l) => l.language))].sort((a, b) => a.localeCompare(b, "sv"));
    return { workAreas: areas.map((w) => ({ id: w.id, name: w.name, color: w.color })), languages, employees: rows };
  });

  // Replace an employee's skill and/or language levels.
  app.put("/employees/:id/skills", async (req) => {
    const { id } = parse(IdParams, req.params);
    const b = parse(EmployeeSkillsPut, req.body);
    const [e] = await app.db.select().from(employees).where(and(eq(employees.id, id), eq(employees.ownerId, req.ownerId)));
    if (!e) throw notFound("Den anställda");
    await app.db.transaction(async (tx) => {
      if (b.skillLevels !== undefined) {
        await validateWorkAreaIds(tx, req.ownerId, b.skillLevels.map((l) => l.workAreaId));
        await replaceSkillLevels(tx, id, b.skillLevels);
      }
      if (b.languageLevels !== undefined) await replaceLanguages(tx, id, b.languageLevels);
    });
    const extras = (await employeeExtrasFor(app.db, [id])).get(id) ?? noExtras;
    return employeeOut({ ...e, ...extras });
  });

  // Täckningshjälp: who can cover a work area on a date.
  app.get("/coverage/suggestions", async (req) => {
    const q = parse(CoverageQuery, req.query);
    const date = q.date ?? localDate(new Date());
    const [area] = await app.db.select().from(workAreas).where(and(eq(workAreas.id, q.workAreaId), eq(workAreas.ownerId, req.ownerId)));
    if (!area) throw notFound("Arbetsområdet");
    const { start, end } = dayRange(date);
    const db = app.db;
    const [emps, links, shs, abs, areas] = await Promise.all([
      db.select().from(employees).where(and(eq(employees.ownerId, req.ownerId), eq(employees.active, true))),
      db.select().from(employeeWorkAreas).where(eq(employeeWorkAreas.workAreaId, area.id)),
      db.select().from(shifts).where(and(eq(shifts.ownerId, req.ownerId), lt(shifts.startsAt, end), gt(shifts.endsAt, start))).orderBy(asc(shifts.startsAt)),
      db.select().from(absences).where(and(eq(absences.ownerId, req.ownerId), lte(absences.startsOn, date), gte(absences.endsOn, date))),
      db.select().from(workAreas).where(eq(workAreas.ownerId, req.ownerId)),
    ]);
    const areaName = new Map(areas.map((w) => [w.id, w.name]));
    const level = new Map(links.map((l) => [l.employeeId, l.level as Level]));
    const absent = new Set(abs.filter((a) => a.kind !== "late").map((a) => a.employeeId));
    const shiftsOf = new Map<string, typeof shs>();
    for (const s of shs) shiftsOf.set(s.employeeId, [...(shiftsOf.get(s.employeeId) ?? []), s]);
    const onArea = new Set(shs.filter((s) => s.workAreaId === area.id && !absent.has(s.employeeId)).map((s) => s.employeeId));
    const assignedCount = onArea.size;

    const candidate = (e: (typeof emps)[number], lvl: Level) => {
      const mine = shiftsOf.get(e.id) ?? [];
      const now = new Date();
      const cur = (date === localDate(now) ? mine.find((s) => s.startsAt <= now && s.endsAt > now) : undefined) ?? mine[0];
      return {
        employeeId: e.id, employeeName: e.name, phone: e.phone ?? null, level: lvl,
        currentWorkAreaId: cur?.workAreaId ?? null, currentWorkAreaName: cur?.workAreaId ? areaName.get(cur.workAreaId) ?? null : null,
        shiftStartsAt: cur ? cur.startsAt.toISOString() : null, shiftEndsAt: cur ? cur.endsAt.toISOString() : null,
      };
    };
    const rank = (l: Level) => (l === "certified" ? 0 : 1);
    const byName = (a: { employeeName: string }, b: { employeeName: string }) => a.employeeName.localeCompare(b.employeeName, "sv");

    const availableToday = emps
      .filter((e) => shiftsOf.has(e.id) && !absent.has(e.id) && !onArea.has(e.id) && level.has(e.id))
      .map((e) => candidate(e, level.get(e.id)!))
      .sort((a, b) => rank(a.level) - rank(b.level) || byName(a, b));
    const notScheduledToday = emps
      .filter((e) => !shiftsOf.has(e.id) && level.get(e.id) === "certified")
      .map((e) => candidate(e, "certified" as Level))
      .sort(byName);

    const nameOf = new Map(emps.map((e) => [e.id, e.name]));
    const areaEmployees = new Set(shs.filter((s) => s.workAreaId === area.id).map((s) => s.employeeId));
    const absencesOut = abs.filter((a) => a.kind !== "late" && (areaEmployees.has(a.employeeId) || level.has(a.employeeId)) && nameOf.has(a.employeeId))
      .map((a) => ({ employeeId: a.employeeId, employeeName: nameOf.get(a.employeeId)!, kind: a.kind }));

    return {
      date, workArea: { id: area.id, name: area.name, minStaff: area.minStaff },
      assignedCount, understaffed: assignedCount < area.minStaff,
      absences: absencesOut,
      availableToday, notScheduledToday,
    };
  });
};
