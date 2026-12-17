import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { api, categoryId, createTestApp, login, resetDb } from "./helpers.js";

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app); cookie = await login(app); });
const a = () => api(app, cookie);

describe("seed", () => {
  it("creates the default SEK categories", async () => {
    const items = (await a().get("/categories?limit=200")).json().items;
    expect(items.filter((c: any) => c.kind === "expense").map((c: any) => c.name).sort())
      .toEqual(["Mat", "Restaurang", "Transport", "Boende", "Hälsa", "Nöje", "Övrigt"].sort());
    expect(items.filter((c: any) => c.kind === "income").map((c: any) => c.name)).toEqual(["Lön"]);
  });
});

describe("transactions", () => {
  it("quick-adds, lists with filters, updates and deletes", async () => {
    const mat = await categoryId(app, cookie, "Mat");
    const c = await a().post("/transactions", { kind: "expense", amountMinor: 12950, occurredOn: "2026-12-10", categoryId: mat, description: "ICA" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ kind: "expense", amountMinor: 12950, occurredOn: "2026-12-10", categoryId: mat, source: "manual" });
    await a().post("/transactions", { kind: "expense", amountMinor: 5000, occurredOn: "2026-11-30" });

    const dec = (await a().get("/transactions?from=2026-12-01&to=2026-12-31")).json();
    expect(dec.items).toHaveLength(1);
    expect(dec.nextCursor).toBeNull();
    expect((await a().get(`/transactions?categoryId=${mat}`)).json().items).toHaveLength(1);

    const p = await a().patch(`/transactions/${c.json().id}`, { amountMinor: 13000 });
    expect(p.json().amountMinor).toBe(13000);
    expect((await a().del(`/transactions/${c.json().id}`)).statusCode).toBe(204);
  });

  it("rejects non-positive or fractional amounts", async () => {
    expect((await a().post("/transactions", { kind: "expense", amountMinor: 0, occurredOn: "2026-12-10" })).statusCode).toBe(422);
    expect((await a().post("/transactions", { kind: "expense", amountMinor: 10.5, occurredOn: "2026-12-10" })).statusCode).toBe(422);
  });

  it("POST and PATCH reject with 422 when the category kind doesn't match the transaction kind", async () => {
    const lon = await categoryId(app, cookie, "Lön");
    const mat = await categoryId(app, cookie, "Mat");

    const bad = await a().post("/transactions", { kind: "expense", amountMinor: 1000, occurredOn: "2026-12-10", categoryId: lon });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe("category_kind_mismatch");
    expect(bad.json().error.fields.categoryId).toBeDefined();
    expect((await a().post("/transactions", { kind: "income", amountMinor: 1000, occurredOn: "2026-12-10", categoryId: mat })).statusCode).toBe(422);

    const salary = await a().post("/transactions", { kind: "income", amountMinor: 3000000, occurredOn: "2026-12-25", categoryId: lon });
    expect(salary.statusCode).toBe(201);
    const food = await a().post("/transactions", { kind: "expense", amountMinor: 2000, occurredOn: "2026-12-10", categoryId: mat });

    // changing the category to one of the other kind
    expect((await a().patch(`/transactions/${salary.json().id}`, { categoryId: mat })).statusCode).toBe(422);
    // changing the kind while keeping the category
    const flip = await a().patch(`/transactions/${food.json().id}`, { kind: "income" });
    expect(flip.statusCode).toBe(422);
    expect(flip.json().error.code).toBe("category_kind_mismatch");
    // changing both together to a consistent pair is fine
    expect((await a().patch(`/transactions/${food.json().id}`, { kind: "income", categoryId: lon })).statusCode).toBe(200);
    expect((await a().get(`/transactions?kind=income`)).json().items).toHaveLength(2);
  });

  it("archives a category on delete if it is used", async () => {
    const mat = await categoryId(app, cookie, "Mat");
    const noje = await categoryId(app, cookie, "Nöje");
    await a().post("/transactions", { kind: "expense", amountMinor: 100, occurredOn: "2026-12-01", categoryId: mat });
    expect((await a().del(`/categories/${mat}`)).statusCode).toBe(204);
    expect((await a().get("/categories?archived=true")).json().items.map((c: any) => c.id)).toEqual([mat]);
    expect((await a().del(`/categories/${noje}`)).statusCode).toBe(204);
    const all = (await a().get("/categories?limit=200")).json().items.map((c: any) => c.id);
    expect(all).not.toContain(noje);
  });
});

describe("budgets upsert", () => {
  it("creates then updates the budget for the same category and month", async () => {
    const mat = await categoryId(app, cookie, "Mat");
    const first = await a().put("/budgets", { month: "2026-12", categoryId: mat, limitMinor: 300000 });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ month: "2026-12", categoryId: mat, limitMinor: 300000 });
    const second = await a().put("/budgets", { month: "2026-12", categoryId: mat, limitMinor: 350000 });
    expect(second.json().id).toBe(first.json().id);
    expect(second.json().limitMinor).toBe(350000);
    await a().put("/budgets", { month: "2027-01", categoryId: mat, limitMinor: 1 });

    const dec = (await a().get("/budgets?month=2026-12")).json().items;
    expect(dec).toHaveLength(1);
    expect(dec[0].limitMinor).toBe(350000);
    expect((await a().get("/budgets")).json().items).toHaveLength(2);
  });

  it("validates month format and rejects income categories", async () => {
    const mat = await categoryId(app, cookie, "Mat");
    const lon = await categoryId(app, cookie, "Lön");
    expect((await a().put("/budgets", { month: "2026-12-01", categoryId: mat, limitMinor: 1 })).statusCode).toBe(422);
    expect((await a().put("/budgets", { month: "2026-13", categoryId: mat, limitMinor: 1 })).statusCode).toBe(422);
    expect((await a().put("/budgets", { month: "2026-12", categoryId: lon, limitMinor: 1 })).statusCode).toBe(422);
  });
});

describe("/summary", () => {
  it("returns income, expenses, net, per-category budget status and daily spending", async () => {
    const mat = await categoryId(app, cookie, "Mat");
    const hyra = await categoryId(app, cookie, "Boende");
    const lon = await categoryId(app, cookie, "Lön");
    await a().put("/budgets", { month: "2026-12", categoryId: mat, limitMinor: 300000 });
    await a().post("/transactions", { kind: "income", amountMinor: 3000000, occurredOn: "2026-12-25", categoryId: lon });
    await a().post("/transactions", { kind: "expense", amountMinor: 100000, occurredOn: "2026-12-03", categoryId: mat });
    await a().post("/transactions", { kind: "expense", amountMinor: 250000, occurredOn: "2026-12-03", categoryId: mat });
    await a().post("/transactions", { kind: "expense", amountMinor: 800000, occurredOn: "2026-12-01", categoryId: hyra });
    await a().post("/transactions", { kind: "expense", amountMinor: 4200, occurredOn: "2026-12-05" });
    await a().post("/transactions", { kind: "expense", amountMinor: 999, occurredOn: "2026-11-30", categoryId: mat });

    const r = await a().get("/summary?month=2026-12");
    expect(r.statusCode).toBe(200);
    const s = r.json();
    expect(s).toMatchObject({ month: "2026-12", income: 3000000, expenses: 1154200, net: 3000000 - 1154200 });
    const byId = Object.fromEntries(s.byCategory.map((c: any) => [c.categoryId, c]));
    expect(byId[mat]).toEqual({ categoryId: mat, spent: 350000, limit: 300000, remaining: -50000 });
    expect(byId[hyra]).toEqual({ categoryId: hyra, spent: 800000, limit: null, remaining: null });
    expect(byId["null"]).toEqual({ categoryId: null, spent: 4200, limit: null, remaining: null });
    expect(s.daily).toHaveLength(31);
    expect(s.daily[0]).toEqual({ date: "2026-12-01", spent: 800000 });
    expect(s.daily[2]).toEqual({ date: "2026-12-03", spent: 350000 });
    expect(s.daily[4]).toEqual({ date: "2026-12-05", spent: 4200 });
    expect(s.daily[1].spent).toBe(0);

    expect((await a().get("/summary?month=2026-13")).statusCode).toBe(422);
  });
});

describe("/today", () => {
  it("uses Europe/Stockholm day boundaries", async () => {
    // 2026-12-16 in Stockholm (UTC+1 in winter) is [2026-12-15T23:00Z, 2026-12-16T23:00Z)
    await a().post("/tasks", { title: "late on the 16th", dueAt: "2026-12-16T22:30:00Z" }); // 23:30 local 16th
    await a().post("/tasks", { title: "just after midnight 17th", dueAt: "2026-12-16T23:30:00Z" }); // 00:30 local 17th
    await a().post("/tasks", { title: "early on the 16th", dueAt: "2026-12-15T23:15:00Z" }); // 00:15 local 16th
    await a().post("/tasks", { title: "late on the 15th", dueAt: "2026-12-15T22:00:00Z" }); // 23:00 local 15th
    const doneId = (await a().post("/tasks", { title: "done task", dueAt: "2026-12-16T10:00:00Z" })).json().id;
    await a().patch(`/tasks/${doneId}`, { status: "done" });

    await a().post("/events", { title: "Möte", startsAt: "2026-12-16T09:00:00Z", endsAt: "2026-12-16T10:00:00Z" });
    await a().post("/events", { title: "Night event 17th", startsAt: "2026-12-16T23:30:00Z" });
    const emp = (await a().post("/employees", { name: "Greta" })).json().id;
    await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-15T21:00:00Z", endsAt: "2026-12-16T03:00:00Z" }); // overnight into 16th
    await a().post("/shifts", { employeeId: emp, startsAt: "2026-12-16T23:00:00Z", endsAt: "2026-12-17T03:00:00Z" }); // starts at local midnight 17th

    const mat = await categoryId(app, cookie, "Mat");
    await a().put("/budgets", { month: "2026-12", categoryId: mat, limitMinor: 300000 });
    await a().post("/transactions", { kind: "expense", amountMinor: 15000, occurredOn: "2026-12-16", categoryId: mat });
    await a().post("/transactions", { kind: "expense", amountMinor: 7000, occurredOn: "2026-12-15", categoryId: mat });

    const r = await a().get("/today?date=2026-12-16");
    expect(r.statusCode).toBe(200);
    const t = r.json();
    expect(t.date).toBe("2026-12-16");
    expect(t.tasksDue.map((x: any) => x.title)).toEqual(["early on the 16th", "late on the 16th"]);
    expect(t.overdueTasks.map((x: any) => x.title)).toEqual(["late on the 15th"]);
    expect(t.events.map((x: any) => x.title)).toEqual(["Möte"]);
    expect(t.shifts).toHaveLength(1);
    expect(t.spentToday).toBe(15000);
    expect(t.monthBudgetSummary).toEqual({
      month: "2026-12", income: 0, expenses: 22000, net: -22000, totalLimit: 300000, budgetedSpent: 22000, remaining: 278000,
    });
  });

  it("handles summer time (UTC+2)", async () => {
    await a().post("/tasks", { title: "00:30 CEST on Jul 2", dueAt: "2026-07-01T22:30:00Z" });
    await a().post("/tasks", { title: "23:30 CEST on Jul 1", dueAt: "2026-07-01T21:30:00Z" });
    const t = (await a().get("/today?date=2026-07-01")).json();
    expect(t.tasksDue.map((x: any) => x.title)).toEqual(["23:30 CEST on Jul 1"]);
    expect((await a().get("/today?date=2026-07-02")).json().tasksDue.map((x: any) => x.title)).toEqual(["00:30 CEST on Jul 2"]);
  });

  it("defaults to today and rejects bad dates", async () => {
    const t = await a().get("/today");
    expect(t.statusCode).toBe(200);
    expect(t.json().date).toBe(new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date()));
    expect((await a().get("/today?date=16-12-2026")).statusCode).toBe(422);
  });
});
