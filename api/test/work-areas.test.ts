import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { api, createTestApp, login, OTHER, resetDb } from "./helpers.js";

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app); cookie = await login(app); });
const a = () => api(app, cookie);
const other = async () => api(app, await login(app, OTHER));

async function clearAreas(c = a()) {
  for (const w of (await c.get("/work-areas?includeArchived=true")).json().items) await c.del(`/work-areas/${w.id}`);
}
const areasByName = async (c = a()) =>
  Object.fromEntries((await c.get("/work-areas?includeArchived=true")).json().items.map((w: any) => [w.name, w])) as Record<string, any>;

describe("seed", () => {
  it("seeds the four Swedish default work areas once", async () => {
    const items = (await a().get("/work-areas")).json().items;
    expect(items.map((w: any) => w.name)).toEqual(["Telefon", "Chatt", "Mejl", "Back office"]);
    expect(items.map((w: any) => w.sortOrder)).toEqual([1, 2, 3, 4]);
    expect(items.every((w: any) => w.minStaff === 1 && w.archived === false)).toBe(true);
    const { seedOwner, OWNER_EMAIL } = { seedOwner: (await import("../src/db/seed.js")).seedOwner, OWNER_EMAIL: "leo@example.com" };
    await seedOwner(app.db, { email: OWNER_EMAIL, password: "correct-horse-battery" });
    expect((await a().get("/work-areas")).json().items).toHaveLength(4);
  });

  it("does not re-add defaults once the owner has customised areas", async () => {
    await clearAreas();
    await a().post("/work-areas", { name: "Support" });
    const { seedOwner } = await import("../src/db/seed.js");
    await seedOwner(app.db, { email: "leo@example.com", password: "correct-horse-battery" });
    expect((await a().get("/work-areas")).json().items.map((w: any) => w.name)).toEqual(["Support"]);
  });
});

describe("work areas CRUD", () => {
  it("creates, lists, updates, orders and validates", async () => {
    await clearAreas();
    const c = await a().post("/work-areas", { name: "  Mejl ", color: "#ff0000", minStaff: 2, sortOrder: 2 });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ name: "Mejl", color: "#ff0000", minStaff: 2, sortOrder: 2, archived: false });
    await a().post("/work-areas", { name: "Chatt", sortOrder: 1 });
    await a().post("/work-areas", { name: "Arkiv", sortOrder: 0 });
    expect((await a().get("/work-areas")).json()).toMatchObject({ nextCursor: null });
    expect((await a().get("/work-areas")).json().items.map((w: any) => w.name)).toEqual(["Arkiv", "Chatt", "Mejl"]);
    const def = (await a().post("/work-areas", { name: "Telefon" })).json();
    expect(def).toMatchObject({ minStaff: 1, sortOrder: 0, color: null });

    const id = c.json().id;
    const p = await a().patch(`/work-areas/${id}`, { name: "E-post", minStaff: 0, archived: true });
    expect(p.statusCode).toBe(200);
    expect(p.json()).toMatchObject({ name: "E-post", minStaff: 0, archived: true });
    expect((await a().get("/work-areas")).json().items.map((w: any) => w.name)).not.toContain("E-post");
    expect((await a().get("/work-areas?includeArchived=true")).json().items.map((w: any) => w.name)).toContain("E-post");
    expect((await a().patch(`/work-areas/${id}`, { archived: false })).json().archived).toBe(false);

    expect((await a().post("/work-areas", { name: "" })).statusCode).toBe(422);
    expect((await a().post("/work-areas", { name: "X", minStaff: -1 })).statusCode).toBe(422);
    expect((await a().patch(`/work-areas/${id}`, { minStaff: -2 })).statusCode).toBe(422);
    expect((await a().patch("/work-areas/00000000-0000-4000-8000-000000000000", { name: "Y" })).statusCode).toBe(404);
  });

  it("returns 409 for a duplicate name (create and rename), scoped per owner", async () => {
    const dup = await a().post("/work-areas", { name: "Telefon" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("work_area_name_taken");
    expect(dup.json().error.message).toMatch(/arbetsområde/);
    const byName = await areasByName();
    expect((await a().patch(`/work-areas/${byName["Chatt"].id}`, { name: "Mejl" })).statusCode).toBe(409);
    expect((await a().patch(`/work-areas/${byName["Chatt"].id}`, { name: "Chatt" })).statusCode).toBe(200);
    // same name is fine for another owner
    expect((await (await other()).get("/work-areas")).json().items.map((w: any) => w.name)).toContain("Telefon");
  });

  it("is owner-scoped", async () => {
    const mine = (await areasByName())["Telefon"].id;
    const o = await other();
    expect((await o.patch(`/work-areas/${mine}`, { name: "Kapad" })).statusCode).toBe(404);
    expect((await o.del(`/work-areas/${mine}`)).statusCode).toBe(404);
    expect((await areasByName())["Telefon"].name).toBe("Telefon");
  });

  it("hard-deletes an unused area and archives one used by a shift or template", async () => {
    const byName = await areasByName();
    // unused -> deleted
    expect((await a().del(`/work-areas/${byName["Mejl"].id}`)).statusCode).toBe(204);
    expect((await areasByName())["Mejl"]).toBeUndefined();

    // used by a shift -> archived, shift keeps the reference
    const emp = (await a().post("/employees", { name: "Anna" })).json().id;
    const tel = byName["Telefon"].id;
    const sh = await a().post("/shifts", { employeeId: emp, startsAt: "2099-01-05T08:00:00+01:00", endsAt: "2099-01-05T16:00:00+01:00", workAreaId: tel });
    expect(sh.statusCode).toBe(201);
    expect((await a().del(`/work-areas/${tel}`)).statusCode).toBe(204);
    expect((await areasByName())["Telefon"].archived).toBe(true);

    expect((await a().get("/shifts")).json().items[0].workAreaId).toBe(tel);

    // used by a template -> archived
    const chatt = byName["Chatt"].id;
    expect((await a().post("/shift-templates", { name: "Dag", startTime: "08:00", endTime: "16:00", workAreaId: chatt })).statusCode).toBe(201);
    expect((await a().del(`/work-areas/${chatt}`)).statusCode).toBe(204);
    expect((await areasByName())["Chatt"].archived).toBe(true);

    // only linked to an employee -> deleted, link cascades
    const bo = byName["Back office"].id;
    await a().patch(`/employees/${emp}`, { workAreaIds: [bo] });
    expect((await a().del(`/work-areas/${bo}`)).statusCode).toBe(204);
    expect((await a().get(`/employees/${emp}`)).json().workAreaIds).toEqual([]);
    expect((await a().del(`/work-areas/${bo}`)).statusCode).toBe(404);
  });
});

describe("employees and work areas", () => {
  it("accepts workAreaIds on create/patch and returns them, plus workAreas on detail", async () => {
    const byName = await areasByName();
    const tel = byName["Telefon"], chatt = byName["Chatt"];
    const c = await a().post("/employees", { name: "Anna", workAreaIds: [chatt.id, tel.id, tel.id] });
    expect(c.statusCode).toBe(201);
    expect(c.json().workAreaIds).toEqual([tel.id, chatt.id]); // ordered by sortOrder
    const id = c.json().id;
    const plain = (await a().post("/employees", { name: "Bo" })).json();
    expect(plain.workAreaIds).toEqual([]);

    const d = (await a().get(`/employees/${id}`)).json();
    expect(d.workAreaIds).toEqual([tel.id, chatt.id]);
    expect(d.workAreas).toEqual([{ id: tel.id, name: "Telefon", color: null }, { id: chatt.id, name: "Chatt", color: null }]);

    const list = (await a().get("/employees")).json().items;
    expect(list.find((e: any) => e.id === id).workAreaIds).toEqual([tel.id, chatt.id]);

    // patch without workAreaIds leaves them; with replaces; [] clears
    expect((await a().patch(`/employees/${id}`, { phone: "070" })).json().workAreaIds).toEqual([tel.id, chatt.id]);
    expect((await a().patch(`/employees/${id}`, { workAreaIds: [byName["Mejl"].id] })).json().workAreaIds).toEqual([byName["Mejl"].id]);
    expect((await a().patch(`/employees/${id}`, { workAreaIds: [] })).json().workAreaIds).toEqual([]);
  });

  it("rejects work areas of another owner with 422", async () => {
    const theirs = (await (await other()).get("/work-areas")).json().items[0].id;
    const c = await a().post("/employees", { name: "Anna", workAreaIds: [theirs] });
    expect(c.statusCode).toBe(422);
    expect(c.json().error.fields.workAreaIds).toBeTruthy();
    const id = (await a().post("/employees", { name: "Bo" })).json().id;
    const missing = "00000000-0000-4000-8000-000000000000";
    expect((await a().patch(`/employees/${id}`, { workAreaIds: [missing] })).statusCode).toBe(422);
    expect((await a().get("/employees")).json().items.find((e: any) => e.name === "Anna")).toBeUndefined();
  });
});

describe("shifts and templates with work areas", () => {
  it("stores, updates, clears and filters workAreaId; validates ownership", async () => {
    const byName = await areasByName();
    const tel = byName["Telefon"].id, chatt = byName["Chatt"].id;
    const emp = (await a().post("/employees", { name: "Anna" })).json().id;
    const emp2 = (await a().post("/employees", { name: "Bo" })).json().id;
    const s1 = await a().post("/shifts", { employeeId: emp, startsAt: "2099-01-05T08:00:00+01:00", endsAt: "2099-01-05T12:00:00+01:00", workAreaId: tel });
    expect(s1.json().workAreaId).toBe(tel);
    const s2 = await a().post("/shifts", { employeeId: emp2, startsAt: "2099-01-05T08:00:00+01:00", endsAt: "2099-01-05T12:00:00+01:00", workAreaId: chatt });
    const s3 = await a().post("/shifts", { employeeId: emp, startsAt: "2099-01-06T08:00:00+01:00", endsAt: "2099-01-06T12:00:00+01:00" });
    expect(s3.json().workAreaId).toBeNull();

    expect((await a().get(`/shifts?workAreaId=${tel}`)).json().items.map((s: any) => s.id)).toEqual([s1.json().id]);
    expect((await a().get("/shifts")).json().items).toHaveLength(3);

    expect((await a().patch(`/shifts/${s2.json().id}`, { workAreaId: tel })).json().workAreaId).toBe(tel);
    expect((await a().patch(`/shifts/${s2.json().id}`, { note: "x" })).json().workAreaId).toBe(tel);
    expect((await a().patch(`/shifts/${s2.json().id}`, { workAreaId: null })).json().workAreaId).toBeNull();

    const theirs = (await (await other()).get("/work-areas")).json().items[0].id;
    const bad = await a().post("/shifts", { employeeId: emp, startsAt: "2099-02-01T08:00:00+01:00", endsAt: "2099-02-01T12:00:00+01:00", workAreaId: theirs });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.fields.workAreaId).toBeTruthy();
    expect((await a().patch(`/shifts/${s1.json().id}`, { workAreaId: theirs })).statusCode).toBe(422);

    const t = await a().post("/shift-templates", { name: "Dag", startTime: "08:00", endTime: "16:00", workAreaId: tel });
    expect(t.statusCode).toBe(201);
    expect(t.json().workAreaId).toBe(tel);
    expect((await a().post("/shift-templates", { name: "Kväll", startTime: "16:00", endTime: "22:00" })).json().workAreaId).toBeNull();
    expect((await a().get("/shift-templates")).json().items.find((x: any) => x.id === t.json().id).workAreaId).toBe(tel);
    expect((await a().patch(`/shift-templates/${t.json().id}`, { workAreaId: chatt })).json().workAreaId).toBe(chatt);
    expect((await a().patch(`/shift-templates/${t.json().id}`, { workAreaId: null })).json().workAreaId).toBeNull();
    expect((await a().post("/shift-templates", { name: "Fel", startTime: "08:00", endTime: "16:00", workAreaId: theirs })).statusCode).toBe(422);
    expect((await a().patch(`/shift-templates/${t.json().id}`, { workAreaId: theirs })).statusCode).toBe(422);
  });
});

describe("GET /today workAreaStaffing", () => {
  it("reports staffing per active area with understaffed true/false", async () => {
    const byName = await areasByName();
    const tel = byName["Telefon"].id;
    await a().patch(`/work-areas/${tel}`, { minStaff: 2 });
    await a().patch(`/work-areas/${byName["Mejl"].id}`, { minStaff: 0 });
    await a().patch(`/work-areas/${byName["Back office"].id}`, { archived: true });
    const anna = (await a().post("/employees", { name: "Anna" })).json().id;
    const bo = (await a().post("/employees", { name: "Bo" })).json().id;
    const mk = (employeeId: string, s: string, e: string, workAreaId?: string) =>
      a().post("/shifts", { employeeId, startsAt: s, endsAt: e, ...(workAreaId ? { workAreaId } : {}) });
    // Stockholm winter day 2099-01-12
    await mk(anna, "2099-01-12T08:00:00+01:00", "2099-01-12T12:00:00+01:00", tel);
    await mk(anna, "2099-01-12T13:00:00+01:00", "2099-01-12T17:00:00+01:00", tel); // same person twice counts once
    await mk(bo, "2099-01-11T22:00:00+01:00", "2099-01-12T02:00:00+01:00", tel); // overnight from previous day overlaps
    await mk(bo, "2099-01-12T09:00:00+01:00", "2099-01-12T15:00:00+01:00", byName["Chatt"].id);
    await mk(anna, "2099-01-13T08:00:00+01:00", "2099-01-13T12:00:00+01:00", tel); // other day

    const t = (await a().get("/today?date=2099-01-12")).json();
    expect(t.shifts).toHaveLength(4);
    expect(t.workAreaStaffing.map((w: any) => w.name)).toEqual(["Telefon", "Chatt", "Mejl"]);
    const [telefon, chatt, mejl] = t.workAreaStaffing;
    expect(telefon).toMatchObject({ id: tel, minStaff: 2, assignedCount: 2, understaffed: false });
    expect(telefon.shifts).toHaveLength(3);
    expect(telefon.shifts.map((s: any) => s.employeeName).sort()).toEqual(["Anna", "Anna", "Bo"]);
    expect(Object.keys(telefon.shifts[0]).sort()).toEqual(["employeeId", "employeeName", "endsAt", "id", "startsAt", "absent"].sort());
    expect(chatt).toMatchObject({ minStaff: 1, assignedCount: 1, understaffed: false });
    expect(mejl).toMatchObject({ minStaff: 0, assignedCount: 0, understaffed: false, shifts: [] });

    // understaffed: Telefon needs 3
    await a().patch(`/work-areas/${tel}`, { minStaff: 3 });
    const t2 = (await a().get("/today?date=2099-01-12")).json();
    expect(t2.workAreaStaffing[0]).toMatchObject({ assignedCount: 2, understaffed: true });

    // other owner sees only their own areas, empty
    const o = (await (await other()).get("/today?date=2099-01-12")).json();
    expect(o.workAreaStaffing).toHaveLength(4);
    expect(o.workAreaStaffing.every((w: any) => w.assignedCount === 0 && w.understaffed)).toBe(true);
  });
});

void sql;
