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

describe("budgeting removed", () => {
  it("money tables and enum are gone, and money routes return 404", async () => {
    const t = (await app.db.execute(sql`select table_name from information_schema.tables where table_schema = 'public'`)).rows as any[];
    const names = t.map((r) => r.table_name);
    for (const n of ["categories", "transactions", "budgets"]) expect(names).not.toContain(n);
    expect(names).toContain("reminders");
    const enums = ((await app.db.execute(sql`select typname from pg_type where typtype = 'e'`)).rows as any[]).map((r) => r.typname);
    expect(enums).not.toContain("txn_kind");
    expect(enums).toEqual(expect.arrayContaining(["item_tag", "reminder_repeat"]));
    const cols = ((await app.db.execute(sql`select column_name from information_schema.columns where table_name = 'users'`)).rows as any[]).map((r) => r.column_name);
    expect(cols).not.toContain("currency");
    for (const url of ["/categories", "/transactions", "/budgets", "/summary"]) expect((await a().get(url)).statusCode).toBe(404);
  });

  it("upgrades a database that has the old budgeting tables", async () => {
    // The test DB is migrated from scratch; check migration 0003 drops them by inspecting its SQL.
    const { readFileSync } = await import("node:fs");
    const sqlText = readFileSync(new URL("../drizzle/0003_drop_budget_add_reminders.sql", import.meta.url), "utf8");
    for (const stmt of ['DROP TABLE "budgets"', 'DROP TABLE "categories"', 'DROP TABLE "transactions"', 'DROP TYPE "public"."txn_kind"', 'DROP COLUMN "currency"']) {
      expect(sqlText).toContain(stmt);
    }
  });
});

describe("reminders", () => {
  it("creates, lists, gets, updates and deletes reminders", async () => {
    const emp = (await a().post("/employees", { name: "Anna" })).json().id;
    const c = await a().post("/reminders", { title: "  Följ upp eskalering ", remindAt: "2026-12-17T09:00:00+01:00", employeeId: emp, tag: "escalation", note: "Kund väntar" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({
      title: "Följ upp eskalering", remindAt: "2026-12-17T08:00:00.000Z", employeeId: emp, tag: "escalation",
      repeat: "none", done: false, completedAt: null, note: "Kund väntar",
    });
    const plain = await a().post("/reminders", { title: "Ring kund", remindAt: "2026-12-16T10:00:00Z", repeat: "weekly" });
    expect(plain.json()).toMatchObject({ employeeId: null, tag: "general", repeat: "weekly" });

    const list = (await a().get("/reminders")).json();
    expect(list.items.map((r: any) => r.title)).toEqual(["Ring kund", "Följ upp eskalering"]);
    expect(list.nextCursor).toBeNull();
    expect((await a().get("/reminders?tag=escalation")).json().items).toHaveLength(1);
    expect((await a().get(`/reminders?employeeId=${emp}`)).json().items).toHaveLength(1);
    expect((await a().get("/reminders?from=2026-12-17&to=2026-12-17")).json().items.map((r: any) => r.title)).toEqual(["Följ upp eskalering"]);

    const id = c.json().id;
    expect((await a().get(`/reminders/${id}`)).json().title).toBe("Följ upp eskalering");
    const p = await a().patch(`/reminders/${id}`, { title: "Eskalering klar snart", repeat: "daily" });
    expect(p.json()).toMatchObject({ title: "Eskalering klar snart", repeat: "daily" });
    expect((await a().del(`/reminders/${id}`)).statusCode).toBe(204);
    expect((await a().get(`/reminders/${id}`)).statusCode).toBe(404);
    expect((await a().del(`/reminders/${id}`)).statusCode).toBe(404);
  });

  it("stamps completedAt when done and clears it when reopened", async () => {
    const id = (await a().post("/reminders", { title: "Återuppringning", remindAt: "2026-12-17T09:00:00Z", tag: "callback", repeat: "none" })).json().id;
    const done = await a().patch(`/reminders/${id}`, { done: true });
    expect(done.json().done).toBe(true);
    expect(done.json().completedAt).toMatch(/^\d{4}-/);
    const again = await a().patch(`/reminders/${id}`, { done: true, title: "Fortfarande klar" });
    expect(again.json().completedAt).toBe(done.json().completedAt);
    const reopened = await a().patch(`/reminders/${id}`, { done: false });
    expect(reopened.json()).toMatchObject({ done: false, completedAt: null });
    expect((await a().get("/reminders?done=true")).json().items).toHaveLength(0);
    expect((await a().get("/reminders?done=false")).json().items).toHaveLength(1);
  });

  it("validates input and scopes by owner", async () => {
    expect((await a().post("/reminders", { title: "", remindAt: "2026-12-17" })).statusCode).toBe(422);
    expect((await a().post("/reminders", { title: "x", remindAt: "2026-12-17T09:00:00Z", tag: "nope" })).statusCode).toBe(422);
    expect((await a().post("/reminders", { title: "x", remindAt: "2026-12-17T09:00:00Z", repeat: "yearly" })).statusCode).toBe(422);
    const foreign = (await api(app, await login(app, OTHER)).post("/employees", { name: "Foreign" })).json().id;
    expect((await a().post("/reminders", { title: "x", remindAt: "2026-12-17T09:00:00Z", employeeId: foreign })).statusCode).toBe(422);

    const mine = (await a().post("/reminders", { title: "Min", remindAt: "2026-12-17T09:00:00Z" })).json().id;
    const other = api(app, await login(app, OTHER));
    expect((await other.get(`/reminders/${mine}`)).statusCode).toBe(404);
    expect((await other.patch(`/reminders/${mine}`, { done: true })).statusCode).toBe(404);
    expect((await other.del(`/reminders/${mine}`)).statusCode).toBe(404);
    expect((await other.get("/reminders")).json().items).toHaveLength(0);
    expect((await app.inject({ method: "GET", url: "/api/v1/reminders" })).statusCode).toBe(401);
  });

  it("includes upcomingReminders on the employee detail", async () => {
    const emp = (await a().post("/employees", { name: "Björn" })).json().id;
    await a().post("/reminders", { title: "Senare", remindAt: "2027-01-10T09:00:00Z", employeeId: emp });
    await a().post("/reminders", { title: "Tidigare", remindAt: "2027-01-05T09:00:00Z", employeeId: emp, tag: "one_on_one" });
    const doneId = (await a().post("/reminders", { title: "Klar", remindAt: "2027-01-06T09:00:00Z", employeeId: emp })).json().id;
    await a().patch(`/reminders/${doneId}`, { done: true });
    await a().post("/reminders", { title: "Utan person", remindAt: "2027-01-07T09:00:00Z" });
    const e = (await a().get(`/employees/${emp}`)).json();
    expect(e.upcomingReminders.map((r: any) => r.title)).toEqual(["Tidigare", "Senare"]);
  });
});

describe("/today", () => {
  it("uses Europe/Stockholm day boundaries for tasks, events, shifts and reminders", async () => {
    // 2026-12-16 in Stockholm (UTC+1 in winter) is [2026-12-15T23:00Z, 2026-12-16T23:00Z)
    await a().post("/tasks", { title: "late on the 16th", dueAt: "2026-12-16T22:30:00Z" });
    await a().post("/tasks", { title: "just after midnight 17th", dueAt: "2026-12-16T23:30:00Z" });
    await a().post("/tasks", { title: "early on the 16th", dueAt: "2026-12-15T23:15:00Z" });
    await a().post("/tasks", { title: "late on the 15th", dueAt: "2026-12-15T22:00:00Z" });
    const doneId = (await a().post("/tasks", { title: "done task", dueAt: "2026-12-16T10:00:00Z" })).json().id;
    await a().patch(`/tasks/${doneId}`, { status: "done" });

    await a().post("/events", { title: "Möte", startsAt: "2026-12-16T09:00:00Z", endsAt: "2026-12-16T10:00:00Z" });
    await a().post("/events", { title: "Night event 17th", startsAt: "2026-12-16T23:30:00Z" });
    const emp = (await a().post("/employees", { name: "Greta" })).json().id;
    await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-15T21:00:00Z", endsAt: "2026-12-16T03:00:00Z" });
    await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-16T23:00:00Z", endsAt: "2026-12-17T03:00:00Z" });

    await a().post("/reminders", { title: "late reminder 16th", remindAt: "2026-12-16T22:30:00Z" }); // 23:30 local
    await a().post("/reminders", { title: "first minute of 17th", remindAt: "2026-12-16T23:00:00Z" }); // 00:00 local 17th
    await a().post("/reminders", { title: "late reminder 15th", remindAt: "2026-12-15T22:00:00Z" });
    const doneRem = (await a().post("/reminders", { title: "done reminder", remindAt: "2026-12-16T10:00:00Z" })).json().id;
    await a().patch(`/reminders/${doneRem}`, { done: true });
    const doneOld = (await a().post("/reminders", { title: "done old reminder", remindAt: "2026-12-10T10:00:00Z" })).json().id;
    await a().patch(`/reminders/${doneOld}`, { done: true });

    const r = await a().get("/today?date=2026-12-16");
    expect(r.statusCode).toBe(200);
    const t = r.json();
    expect(Object.keys(t).sort()).toEqual(["date", "events", "overdueReminders", "overdueTasks", "remindersDue", "shifts", "tasksDue", "workAreaStaffing", "absencesToday", "checklists", "handoverSummary", "upcomingBirthdays", "upcomingAnniversaries", "activeIncidents", "vipReminders", "breaks", "breakDips", "inboxCount", "teamPulseToday"].sort());
    expect(t.date).toBe("2026-12-16");
    expect(t.tasksDue.map((x: any) => x.title)).toEqual(["early on the 16th", "late on the 16th"]);
    expect(t.overdueTasks.map((x: any) => x.title)).toEqual(["late on the 15th"]);
    expect(t.events.map((x: any) => x.title)).toEqual(["Möte"]);
    expect(t.shifts).toHaveLength(1);
    expect(t.remindersDue.map((x: any) => x.title)).toEqual(["late reminder 16th"]);
    expect(t.overdueReminders.map((x: any) => x.title)).toEqual(["late reminder 15th"]);

    const t17 = (await a().get("/today?date=2026-12-17")).json();
    expect(t17.remindersDue.map((x: any) => x.title)).toEqual(["first minute of 17th"]);
    expect(t17.overdueReminders.map((x: any) => x.title)).toEqual(["late reminder 15th", "late reminder 16th"]);
  });

  it("handles summer time (UTC+2) for reminders", async () => {
    await a().post("/reminders", { title: "00:30 CEST on Jul 2", remindAt: "2026-07-01T22:30:00Z" });
    await a().post("/reminders", { title: "23:30 CEST on Jul 1", remindAt: "2026-07-01T21:30:00Z" });
    await a().post("/tasks", { title: "00:30 CEST on Jul 2", dueAt: "2026-07-01T22:30:00Z" });
    await a().post("/tasks", { title: "23:30 CEST on Jul 1", dueAt: "2026-07-01T21:30:00Z" });
    const t = (await a().get("/today?date=2026-07-01")).json();
    expect(t.remindersDue.map((x: any) => x.title)).toEqual(["23:30 CEST on Jul 1"]);
    expect(t.tasksDue.map((x: any) => x.title)).toEqual(["23:30 CEST on Jul 1"]);
    const t2 = (await a().get("/today?date=2026-07-02")).json();
    expect(t2.remindersDue.map((x: any) => x.title)).toEqual(["00:30 CEST on Jul 2"]);
    expect(t2.overdueReminders.map((x: any) => x.title)).toEqual(["23:30 CEST on Jul 1"]);
  });

  it("defaults to today and rejects bad dates", async () => {
    const t = await a().get("/today");
    expect(t.statusCode).toBe(200);
    expect(t.json().date).toBe(new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date()));
    expect((await a().get("/today?date=16-12-2026")).statusCode).toBe(422);
  });
});

describe("note tags", () => {
  it("defaults to general, accepts CS tags, filters by ?tag= and updates", async () => {
    const emp = (await a().post("/employees", { name: "Cilla" })).json().id;
    const n1 = await a().post("/notes", { body: "Vanlig" });
    expect(n1.json().tag).toBe("general");
    await a().post("/notes", { body: "1:1 med Cilla", employeeId: emp, tag: "one_on_one" });
    const n3 = (await a().post("/notes", { body: "Överlämning", tag: "handover" })).json();
    await a().post("/notes", { body: "Eskalering", tag: "escalation" });

    expect((await a().get("/notes?tag=one_on_one")).json().items.map((n: any) => n.body)).toEqual(["1:1 med Cilla"]);
    expect((await a().get("/notes?tag=handover")).json().items).toHaveLength(1);
    expect((await a().get(`/notes?tag=one_on_one&employeeId=${emp}`)).json().items).toHaveLength(1);
    expect((await a().get("/notes?tag=absence")).json().items).toHaveLength(0);
    expect((await a().get("/notes?tag=bogus")).statusCode).toBe(422);
    expect((await a().post("/notes", { body: "x", tag: "bogus" })).statusCode).toBe(422);

    const p = await a().patch(`/notes/${n3.id}`, { tag: "coaching" });
    expect(p.json().tag).toBe("coaching");
    expect((await a().get("/notes?tag=coaching")).json().items).toHaveLength(1);
  });
});
