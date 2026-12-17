import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { api, categoryId, createTestApp, login, OTHER, OWNER, resetDb } from "./helpers.js";

let app: FastifyInstance;
let cookie: string;
let otherCookie: string;

beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => {
  await resetDb(app);
  cookie = await login(app);
  otherCookie = await login(app, OTHER);
});

const a = () => api(app, cookie);

describe("auth", () => {
  it("logs in, sets an httpOnly SameSite=Lax cookie, and returns the user", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: OWNER });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email: OWNER.email, role: "owner", currency: "SEK", timezone: "Europe/Stockholm" });
    expect(res.json().user.passwordHash).toBeUndefined();
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toMatch(/sid=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
  });

  it("stores passwords as argon2id hashes", async () => {
    const r = await app.db.execute(sql`select password_hash from users where email = ${OWNER.email}`);
    expect((r.rows[0] as any).password_hash).toMatch(/^\$argon2id\$/);
  });

  it("is case-insensitive on email (citext)", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { ...OWNER, email: "LEO@Example.com" } });
    expect(res.statusCode).toBe(200);
  });

  it("rejects a wrong password with 401 in the error shape", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { ...OWNER, password: "wrong" } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: { code: "invalid_credentials", message: expect.any(String) } });
  });

  it("requires the cookie on protected routes, including /auth/me", async () => {
    for (const url of ["/api/v1/auth/me", "/api/v1/tasks", "/api/v1/today", "/api/v1/summary"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe("unauthorized");
    }
    const tampered = await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie: cookie.replace(/.$/, "x") } });
    expect(tampered.statusCode).toBe(401);
  });

  it("returns the current user from /auth/me and logs out", async () => {
    const me = await a().get("/auth/me");
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe(OWNER.email);
    const out = await a().post("/auth/logout");
    expect(out.statusCode).toBe(204);
    expect(String(out.headers["set-cookie"])).toMatch(/sid=;/);
  });

  it("serves the OpenAPI spec without auth", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    expect(res.json().openapi).toBe("3.1.0");
    expect(res.json().paths["/tasks"]).toBeDefined();
  });

  it("scopes data by owner", async () => {
    const t = await a().post("/tasks", { title: "Mine" });
    const id = t.json().id;
    const other = api(app, otherCookie);
    expect((await other.get(`/tasks/${id}`)).statusCode).toBe(404);
    expect((await other.patch(`/tasks/${id}`, { title: "Hacked" })).statusCode).toBe(404);
    expect((await other.del(`/tasks/${id}`)).statusCode).toBe(404);
    expect((await other.get("/tasks")).json().items).toHaveLength(0);
    expect((await a().get(`/tasks/${id}`)).json().title).toBe("Mine");
  });
});

describe("tasks", () => {
  it("creates, lists, updates and deletes tasks", async () => {
    const c = await a().post("/tasks", { title: "  Planera veckan ", priority: "high", dueAt: "2026-12-17T09:00:00+01:00" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ title: "Planera veckan", priority: "high", status: "todo", assigneeId: null, completedAt: null });
    expect(c.json().dueAt).toBe("2026-12-17T08:00:00.000Z"); // stored/returned as UTC

    const list = await a().get("/tasks");
    expect(list.json()).toMatchObject({ nextCursor: null });
    expect(list.json().items).toHaveLength(1);

    const p = await a().patch(`/tasks/${c.json().id}`, { description: "Detaljer" });
    expect(p.json().description).toBe("Detaljer");
    expect((await a().del(`/tasks/${c.json().id}`)).statusCode).toBe(204);
    expect((await a().get(`/tasks/${c.json().id}`)).statusCode).toBe(404);
  });

  it("stamps completedAt when set to done and clears it when reopened", async () => {
    const id = (await a().post("/tasks", { title: "Done me" })).json().id;
    const done = await a().patch(`/tasks/${id}`, { status: "done" });
    expect(done.json().status).toBe("done");
    expect(done.json().completedAt).toMatch(/^\d{4}-/);
    const again = await a().patch(`/tasks/${id}`, { status: "done", title: "Still done" });
    expect(again.json().completedAt).toBe(done.json().completedAt);
    const reopened = await a().patch(`/tasks/${id}`, { status: "in_progress" });
    expect(reopened.json().completedAt).toBeNull();
  });

  it("filters by status, assigneeId=me and due range, and paginates", async () => {
    const emp = (await a().post("/employees", { name: "Anna" })).json();
    await a().post("/tasks", { title: "own 1", dueAt: "2026-12-16T10:00:00Z" });
    await a().post("/tasks", { title: "own 2", dueAt: "2026-12-18T10:00:00Z" });
    await a().post("/tasks", { title: "assigned", assigneeId: emp.id });
    await a().post("/tasks", { title: "no due" });

    expect((await a().get("/tasks?assigneeId=me")).json().items).toHaveLength(3);
    expect((await a().get(`/tasks?assigneeId=${emp.id}`)).json().items.map((t: any) => t.title)).toEqual(["assigned"]);
    const ranged = (await a().get("/tasks?dueFrom=2026-12-16&dueTo=2026-12-16")).json().items;
    expect(ranged.map((t: any) => t.title)).toEqual(["own 1"]);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r = (await a().get(`/tasks?limit=1${cursor ? `&cursor=${cursor}` : ""}`)).json();
      seen.push(...r.items.map((t: any) => t.title));
      cursor = r.nextCursor;
    } while (cursor);
    expect(seen).toEqual(["own 1", "own 2", "assigned", "no due"]); // due date asc, nulls last
  });

  it("validates input with 422 and field errors", async () => {
    const r = await a().post("/tasks", { title: "", priority: "urgent" });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe("validation_error");
    expect(Object.keys(r.json().error.fields)).toEqual(expect.arrayContaining(["title", "priority"]));
    expect((await a().get("/tasks/not-a-uuid")).statusCode).toBe(422);
  });
});

describe("employees", () => {
  it("DELETE /employees/:id archives instead of deleting, keeping shifts and notes", async () => {
    const emp = (await a().post("/employees", { name: "Björn", roleTitle: "Kock" })).json();
    const start = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const end = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const shift = await a().post("/shifts", { employeeId: emp.id, startsAt: start, endsAt: end });
    expect(shift.statusCode).toBe(201);
    await a().post("/notes", { body: "Bra jobbat", employeeId: emp.id });

    const del = await a().del(`/employees/${emp.id}`);
    expect(del.statusCode).toBe(204);

    const got = await a().get(`/employees/${emp.id}`);
    expect(got.statusCode).toBe(200);
    expect(got.json().active).toBe(false);
    expect(got.json().upcomingShifts).toHaveLength(1);
    expect(got.json().latestNotes).toHaveLength(1);
    expect((await a().get("/employees?active=true")).json().items).toHaveLength(0);
    expect((await a().get("/employees?active=false")).json().items).toHaveLength(1);

    const restored = await a().post(`/employees/${emp.id}/restore`);
    expect(restored.json().active).toBe(true);
    expect((await a().post(`/employees/${emp.id}/archive`)).json().active).toBe(false);
  });

  it("returns 404 when archiving another owner's employee", async () => {
    const emp = (await a().post("/employees", { name: "Cilla" })).json();
    expect((await api(app, otherCookie).del(`/employees/${emp.id}`)).statusCode).toBe(404);
    expect((await a().get(`/employees/${emp.id}`)).json().active).toBe(true);
  });
});

describe("shifts overlap", () => {
  let emp: string;
  beforeEach(async () => { emp = (await a().post("/employees", { name: "David" })).json().id; });

  it("returns 409 when a shift overlaps another shift for the same employee", async () => {
    expect((await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-17T08:00:00Z", endsAt: "2026-12-17T12:00:00Z" })).statusCode).toBe(201);
    for (const [s, e] of [
      ["2026-12-17T11:00:00Z", "2026-12-17T13:00:00Z"],
      ["2026-12-17T07:00:00Z", "2026-12-17T08:30:00Z"],
      ["2026-12-17T09:00:00Z", "2026-12-17T10:00:00Z"],
      ["2026-12-17T06:00:00Z", "2026-12-17T14:00:00Z"],
    ]) {
      const r = await a().post("/shifts", { employeeId: emp, startsAt: s, endsAt: e });
      expect(r.statusCode).toBe(409);
      expect(r.json().error.code).toBe("shift_overlap");
    }
    // back-to-back is allowed
    expect((await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-17T12:00:00Z", endsAt: "2026-12-17T16:00:00Z" })).statusCode).toBe(201);
    // same time for a different employee is allowed
    const other = (await a().post("/employees", { name: "Eva" })).json().id;
    expect((await a().post("/shifts", { employeeId: other, startsAt: "2026-12-17T08:00:00Z", endsAt: "2026-12-17T12:00:00Z" })).statusCode).toBe(201);
  });

  it("checks overlap on PATCH but ignores the shift itself", async () => {
    const s1 = (await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-17T08:00:00Z", endsAt: "2026-12-17T12:00:00Z" })).json();
    await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-17T13:00:00Z", endsAt: "2026-12-17T16:00:00Z" });
    expect((await a().patch(`/shifts/${s1.id}`, { endsAt: "2026-12-17T11:00:00Z" })).statusCode).toBe(200);
    expect((await a().patch(`/shifts/${s1.id}`, { endsAt: "2026-12-17T13:30:00Z" })).statusCode).toBe(409);
  });

  it("rejects endsAt <= startsAt with 422 and unknown employees", async () => {
    expect((await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-17T08:00:00Z", endsAt: "2026-12-17T08:00:00Z" })).statusCode).toBe(422);
    const foreign = (await api(app, otherCookie).post("/employees", { name: "Foreign" })).json().id;
    expect((await a().post("/shifts", { employeeId: foreign, startsAt: "2026-12-17T08:00:00Z", endsAt: "2026-12-17T09:00:00Z" })).statusCode).toBe(422);
  });
});

describe("notes check constraint", () => {
  it("rejects a note linked to both an employee and a task (API 422 and DB constraint)", async () => {
    const emp = (await a().post("/employees", { name: "Frida" })).json().id;
    const task = (await a().post("/tasks", { title: "T" })).json().id;
    const r = await a().post("/notes", { body: "x", employeeId: emp, taskId: task });
    expect(r.statusCode).toBe(422);
    expect(r.json().error.code).toBe("note_link_conflict");

    const n = (await a().post("/notes", { body: "linked to employee", employeeId: emp })).json();
    expect((await a().patch(`/notes/${n.id}`, { taskId: task })).statusCode).toBe(422);
    expect((await a().post("/notes", { body: "task note", taskId: task })).statusCode).toBe(201);
    expect((await a().post("/notes", { body: "standalone" })).statusCode).toBe(201);

    // the database itself enforces it too
    const owner = (await app.db.execute(sql`select id from users where email = ${OWNER.email}`)).rows[0] as any;
    await expect(app.db.execute(sql`insert into notes (owner_id, body, employee_id, task_id) values (${owner.id}, 'bad', ${emp}, ${task})`))
      .rejects.toMatchObject({ cause: { code: "23514" } });

    const byEmp = (await a().get(`/notes?employeeId=${emp}`)).json().items;
    expect(byEmp).toHaveLength(1);
    expect((await a().get("/notes?q=STANDALONE")).json().items).toHaveLength(1);
  });
});
