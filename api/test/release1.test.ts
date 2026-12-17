import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { api, createTestApp, login, OTHER, resetDb } from "./helpers.js";
import { nextOccurrence, snoozeUntil, stockholmInstant } from "../src/lib/followups.js";
import { addDays, localDate } from "../src/lib/time.js";

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app); cookie = await login(app); });
const a = () => api(app, cookie);
const other = async () => api(app, await login(app, OTHER));
const emp = async (name: string, extra: Record<string, unknown> = {}) => (await a().post("/employees", { name, ...extra })).json();

describe("absences", () => {
  it("creates, lists with overlap filters, updates and deletes", async () => {
    const anna = await emp("Anna");
    const bo = await emp("Bo");
    const c = await a().post("/absences", { employeeId: anna.id, kind: "sick", startsOn: "2099-03-02", endsOn: "2099-03-04", note: "Feber" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ employeeId: anna.id, kind: "sick", startsOn: "2099-03-02", endsOn: "2099-03-04", note: "Feber" });
    await a().post("/absences", { employeeId: bo.id, kind: "vacation", startsOn: "2099-03-10", endsOn: "2099-03-12" });
    await a().post("/absences", { employeeId: anna.id, kind: "vab", startsOn: "2099-02-27", endsOn: "2099-03-01" });

    const ids = async (q: string) => (await a().get("/absences" + q)).json().items.map((x: any) => x.kind + ":" + x.employeeName);
    expect(await ids("")).toEqual(["vab:Anna", "sick:Anna", "vacation:Bo"]);
    expect(await ids("?from=2099-03-04&to=2099-03-10")).toEqual(["sick:Anna", "vacation:Bo"]);
    expect(await ids("?employeeId=" + anna.id)).toEqual(["vab:Anna", "sick:Anna"]);
    expect((await a().get("/absences")).json().nextCursor).toBeNull();

    const p = await a().patch("/absences/" + c.json().id, { kind: "leave", endsOn: "2099-03-05" });
    expect(p.json()).toMatchObject({ kind: "leave", endsOn: "2099-03-05" });
    expect((await a().patch("/absences/" + c.json().id, { endsOn: "2099-03-01" })).statusCode).toBe(422);
    expect((await a().post("/absences", { employeeId: anna.id, kind: "sick", startsOn: "2099-03-05", endsOn: "2099-03-04" })).statusCode).toBe(422);
    expect((await a().post("/absences", { employeeId: anna.id, kind: "flu", startsOn: "2099-03-05", endsOn: "2099-03-05" })).statusCode).toBe(422);

    expect((await a().del("/absences/" + c.json().id)).statusCode).toBe(204);
    expect((await a().del("/absences/" + c.json().id)).statusCode).toBe(404);
  });

  it("is owner scoped and validates the employee", async () => {
    const anna = await emp("Anna");
    const id = (await a().post("/absences", { employeeId: anna.id, kind: "sick", startsOn: "2099-03-02", endsOn: "2099-03-02" })).json().id;
    const o = await other();
    expect((await o.get("/absences")).json().items).toEqual([]);
    expect((await o.patch("/absences/" + id, { kind: "vab" })).statusCode).toBe(404);
    expect((await o.del("/absences/" + id)).statusCode).toBe(404);
    expect((await o.post("/absences", { employeeId: anna.id, kind: "sick", startsOn: "2099-03-02", endsOn: "2099-03-02" })).statusCode).toBe(422);
    expect((await a().patch("/absences/" + id, { employeeId: (await o.post("/employees", { name: "X" })).json().id })).statusCode).toBe(422);
  });

  it("shows recentAbsences on the employee (latest 10, newest first)", async () => {
    const anna = await emp("Anna");
    for (let i = 1; i <= 12; i++) {
      const d = "2099-04-" + String(i).padStart(2, "0");
      await a().post("/absences", { employeeId: anna.id, kind: "sick", startsOn: d, endsOn: d });
    }
    const d = (await a().get("/employees/" + anna.id)).json();
    expect(d.recentAbsences).toHaveLength(10);
    expect(d.recentAbsences[0].startsOn).toBe("2099-04-12");
    expect(d.recentAbsences[9].startsOn).toBe("2099-04-03");
  });

  it("lists absencesToday and excludes absent employees (not 'late') from staffing", async () => {
    const areas = Object.fromEntries((await a().get("/work-areas")).json().items.map((w: any) => [w.name, w.id]));
    const tel = areas["Telefon"];
    await a().patch("/work-areas/" + tel, { minStaff: 2 });
    const anna = await emp("Anna"), bo = await emp("Bo"), cia = await emp("Cia");
    for (const e of [anna, bo, cia]) {
      await a().post("/shifts", { employeeId: e.id, startsAt: "2099-05-06T08:00:00+02:00", endsAt: "2099-05-06T16:00:00+02:00", workAreaId: tel });
    }
    await a().post("/absences", { employeeId: anna.id, kind: "sick", startsOn: "2099-05-05", endsOn: "2099-05-06" });
    await a().post("/absences", { employeeId: bo.id, kind: "late", startsOn: "2099-05-06", endsOn: "2099-05-06" });
    await a().post("/absences", { employeeId: cia.id, kind: "vacation", startsOn: "2099-05-07", endsOn: "2099-05-08" });

    const t = (await a().get("/today?date=2099-05-06")).json();
    expect(t.absencesToday.map((x: any) => [x.employeeName, x.kind])).toEqual([["Anna", "sick"], ["Bo", "late"]]);
    const telefon = t.workAreaStaffing.find((w: any) => w.id === tel);
    const byName = Object.fromEntries(telefon.shifts.map((s: any) => [s.employeeName, s.absent]));
    expect(byName).toEqual({ Anna: true, Bo: false, Cia: false });
    expect(telefon).toMatchObject({ assignedCount: 2, understaffed: false });

    // Bo also calls in sick -> only Cia remains -> understaffed
    await a().post("/absences", { employeeId: bo.id, kind: "sick", startsOn: "2099-05-06", endsOn: "2099-05-06" });
    const t2 = (await a().get("/today?date=2099-05-06")).json();
    expect(t2.workAreaStaffing.find((w: any) => w.id === tel)).toMatchObject({ assignedCount: 1, understaffed: true });
  });
});

describe("case ID", () => {
  it("stores caseId and filters by caseId and q", async () => {
    const r = await a().post("/reminders", { title: "Eskalering", remindAt: "2099-01-05T09:00:00+01:00", tag: "escalation", caseId: "CS-1001" });
    expect(r.statusCode).toBe(201);
    expect(r.json().caseId).toBe("CS-1001");
    await a().post("/reminders", { title: "Annan", remindAt: "2099-01-05T10:00:00+01:00", caseId: "CS-2002" });
    const plain = (await a().post("/reminders", { title: "Utan", remindAt: "2099-01-05T11:00:00+01:00" })).json();
    expect(plain.caseId).toBeNull();
    expect((await a().get("/reminders?caseId=CS-1001")).json().items.map((x: any) => x.title)).toEqual(["Eskalering"]);
    expect((await a().get("/reminders?q=cs-20")).json().items.map((x: any) => x.title)).toEqual(["Annan"]);
    const p = await a().patch("/reminders/" + plain.id, { caseId: "CS-3003" });
    expect(p.json().caseId).toBe("CS-3003");
    expect((await a().patch("/reminders/" + plain.id, { caseId: null })).json().caseId).toBeNull();
    expect((await a().get("/reminders/" + r.json().id)).json().caseId).toBe("CS-1001");
  });
});

describe("snooze", () => {
  it("computes presets in Europe/Stockholm", () => {
    const now = new Date("2026-12-17T16:30:00Z"); // 17:30 Stockholm
    expect(snoozeUntil("1h", now).toISOString()).toBe("2026-12-17T17:30:00.000Z");
    expect(snoozeUntil("tomorrow_9", now).toISOString()).toBe("2026-12-18T08:00:00.000Z");
    expect(snoozeUntil("next_week", now).toISOString()).toBe("2026-12-24T08:00:00.000Z");
    // summer time and month boundary: 31 March 2027 is the DST switch day; tomorrow is CEST
    expect(snoozeUntil("tomorrow_9", new Date("2027-03-27T23:30:00Z")).toISOString()).toBe("2027-03-29T07:00:00.000Z");
  });

  it("snoozes with presets and custom until, and reopens a done reminder", async () => {
    const id = (await a().post("/reminders", { title: "Ring upp", remindAt: "2020-01-01T09:00:00Z" })).json().id;
    const before = Date.now();
    const h = await a().post("/reminders/" + id + "/snooze", { preset: "1h" });
    expect(h.statusCode).toBe(200);
    const at = new Date(h.json().remindAt).getTime();
    expect(at).toBeGreaterThanOrEqual(before + 3_600_000 - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 3_600_000 + 1000);

    const tm = (await a().post("/reminders/" + id + "/snooze", { preset: "tomorrow_9" })).json();
    expect(tm.remindAt).toBe(stockholmInstant(addDays(localDate(new Date()), 1), "09:00:00").toISOString());
    const nw = (await a().post("/reminders/" + id + "/snooze", { preset: "next_week" })).json();
    expect(nw.remindAt).toBe(stockholmInstant(addDays(localDate(new Date()), 7), "09:00:00").toISOString());

    await a().patch("/reminders/" + id, { done: true });
    const u = await a().post("/reminders/" + id + "/snooze", { until: "2099-06-01T13:15:00+02:00" });
    expect(u.json()).toMatchObject({ remindAt: "2099-06-01T11:15:00.000Z", done: false, completedAt: null });

    expect((await a().post("/reminders/" + id + "/snooze", {})).statusCode).toBe(422);
    expect((await a().post("/reminders/" + id + "/snooze", { preset: "1h", until: "2099-06-01T13:15:00Z" })).statusCode).toBe(422);
    expect((await a().post("/reminders/" + id + "/snooze", { preset: "later" })).statusCode).toBe(422);
    expect((await (await other()).post("/reminders/" + id + "/snooze", { preset: "1h" })).statusCode).toBe(404);
  });
});

describe("recurring reminders and 1:1 tracking", () => {
  it("advances by days and calendar months keeping Stockholm wall-clock time", () => {
    const at = (s: string) => new Date(s);
    expect(nextOccurrence(at("2026-12-17T08:00:00Z"), "daily").toISOString()).toBe("2026-12-18T08:00:00.000Z");
    expect(nextOccurrence(at("2026-12-17T08:00:00Z"), "weekly").toISOString()).toBe("2026-12-24T08:00:00.000Z");
    expect(nextOccurrence(at("2026-12-17T08:00:00Z"), "biweekly").toISOString()).toBe("2026-12-31T08:00:00.000Z");
    // across DST end (25 Oct 2026): 09:00 local stays 09:00 local
    expect(nextOccurrence(at("2026-10-24T07:00:00Z"), "daily").toISOString()).toBe("2026-10-25T08:00:00.000Z");
    // monthly clamps to end of month
    expect(nextOccurrence(at("2027-01-31T08:00:00Z"), "monthly").toISOString()).toBe("2027-02-28T08:00:00.000Z");
    expect(nextOccurrence(at("2026-12-15T08:00:00Z"), "monthly").toISOString()).toBe("2027-01-15T08:00:00.000Z");
  });

  it("creates the next occurrence once when a repeating reminder is completed", async () => {
    const anna = await emp("Anna");
    const r = (await a().post("/reminders", {
      title: "1:1 Anna", note: "Mall", remindAt: "2026-12-17T09:00:00+01:00", employeeId: anna.id, tag: "one_on_one", repeat: "biweekly", caseId: "X1",
    })).json();
    const done = await a().patch("/reminders/" + r.id, { done: true });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ done: true, nextReminder: {
      title: "1:1 Anna", note: "Mall", employeeId: anna.id, tag: "one_on_one", repeat: "biweekly", caseId: "X1", done: false,
      remindAt: "2026-12-31T08:00:00.000Z",
    } });
    expect(done.json().completedAt).toBeTruthy();
    // completing again does not spawn another
    const again = await a().patch("/reminders/" + r.id, { done: true });
    expect(again.json().nextReminder).toBeNull();
    expect((await a().get("/reminders")).json().items).toHaveLength(2);

    const once = (await a().post("/reminders", { title: "Engångs", remindAt: "2026-12-17T09:00:00+01:00" })).json();
    expect((await a().patch("/reminders/" + once.id, { done: true })).json().nextReminder).toBeNull();
    expect((await a().get("/reminders")).json().items).toHaveLength(3);
  });

  it("tracks last 1:1 from completed 1:1 reminders and created 1:1 notes", async () => {
    const today = localDate(new Date());
    const anna = await emp("Anna");
    expect(anna).toMatchObject({ lastOneOnOneOn: null, oneOnOneIntervalDays: 14, daysSinceLastOneOnOne: null, oneOnOneOverdue: true });

    // completing the biweekly 1:1 reminder updates lastOneOnOneOn to today
    const r = (await a().post("/reminders", { title: "1:1", remindAt: "2026-12-17T09:00:00+01:00", employeeId: anna.id, tag: "one_on_one", repeat: "biweekly" })).json();
    await a().patch("/reminders/" + r.id, { done: true });
    let d = (await a().get("/employees/" + anna.id)).json();
    expect(d).toMatchObject({ lastOneOnOneOn: today, daysSinceLastOneOnOne: 0, oneOnOneOverdue: false });

    // non-1:1 completion does not change it
    const bo = await emp("Bo");
    const cb = (await a().post("/reminders", { title: "Ring", remindAt: "2026-12-17T09:00:00+01:00", employeeId: bo.id, tag: "callback" })).json();
    await a().patch("/reminders/" + cb.id, { done: true });
    expect((await a().get("/employees/" + bo.id)).json().lastOneOnOneOn).toBeNull();

    // a 1:1 note updates it; an older stored date is replaced, a newer one is kept
    const cia = await emp("Cia", { lastOneOnOneOn: "2020-01-01" });
    expect((await a().post("/notes", { body: "1:1 med Cia", employeeId: cia.id, tag: "one_on_one" })).statusCode).toBe(201);
    expect((await a().get("/employees/" + cia.id)).json().lastOneOnOneOn).toBe(today);
    const dan = await emp("Dan", { lastOneOnOneOn: "2099-01-01" });
    await a().post("/notes", { body: "1:1", employeeId: dan.id, tag: "one_on_one" });
    expect((await a().get("/employees/" + dan.id)).json().lastOneOnOneOn).toBe("2099-01-01");
    await a().post("/notes", { body: "vanlig", employeeId: bo.id, tag: "general" });
    expect((await a().get("/employees/" + bo.id)).json().lastOneOnOneOn).toBeNull();

    // overdue when days since >= interval
    const old = addDays(today, -14);
    const eva = await emp("Eva", { lastOneOnOneOn: old });
    expect(eva).toMatchObject({ daysSinceLastOneOnOne: 14, oneOnOneOverdue: true });
    const p = await a().patch("/employees/" + eva.id, { oneOnOneIntervalDays: 28 });
    expect(p.json()).toMatchObject({ oneOnOneIntervalDays: 28, daysSinceLastOneOnOne: 14, oneOnOneOverdue: false });
    const recent = await emp("Fredrik", { lastOneOnOneOn: addDays(today, -13) });
    expect(recent).toMatchObject({ daysSinceLastOneOnOne: 13, oneOnOneOverdue: false });
    expect((await a().patch("/employees/" + eva.id, { oneOnOneIntervalDays: 0 })).statusCode).toBe(422);
    expect((await a().patch("/employees/" + eva.id, { lastOneOnOneOn: null })).json()).toMatchObject({ lastOneOnOneOn: null, oneOnOneOverdue: true });

    const list = (await a().get("/employees")).json().items;
    expect(list.find((e: any) => e.id === anna.id)).toMatchObject({ daysSinceLastOneOnOne: 0, oneOnOneOverdue: false });
  });
});

describe("daily checklists", () => {
  const byName = async (q = "") => Object.fromEntries((await a().get("/checklists" + q)).json().items.map((c: any) => [c.name, c]));

  it("seeds two Swedish checklists once", async () => {
    const lists = (await a().get("/checklists")).json();
    expect(lists.nextCursor).toBeNull();
    expect(lists.items.map((c: any) => c.name)).toEqual(["Morgonmöte", "Skiftöverlämning"]);
    expect(lists.items[0].items.map((i: any) => i.label)).toEqual(["Kolla kö och SLA", "Gå igenom dagens frånvaro", "Stäm av öppna eskaleringar"]);
    expect(lists.items[1].items.map((i: any) => i.label)).toEqual(["Sammanfatta öppna eskaleringar", "Notera frånvaro för nästa pass", "Skicka överlämning till nästa teamledare"]);
    expect(lists.items[0].items.every((i: any) => i.completed === false)).toBe(true);
    const { seedOwner } = await import("../src/db/seed.js");
    await seedOwner(app.db, { email: "leo@example.com", password: "correct-horse-battery" });
    expect((await a().get("/checklists")).json().items).toHaveLength(2);
  });

  it("supports CRUD on checklists and items", async () => {
    const c = await a().post("/checklists", { name: "  Kväll ", sortOrder: 5, items: [{ label: "Lås dörren" }, { label: "Stäng kö", sortOrder: 0 }] });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ name: "Kväll", sortOrder: 5, archived: false });
    expect(c.json().items.map((i: any) => i.label)).toEqual(["Stäng kö", "Lås dörren"]);
    expect((await a().post("/checklists", { name: "Kväll" })).statusCode).toBe(409);
    const id = c.json().id;

    const it1 = await a().post("/checklists/" + id + "/items", { label: "Släck", sortOrder: 9 });
    expect(it1.statusCode).toBe(201);
    const itemId = it1.json().id;
    expect((await a().patch("/checklist-items/" + itemId, { label: "Släck lampor" })).json().label).toBe("Släck lampor");
    expect((await a().patch("/checklist-items/" + itemId, { active: false })).json().active).toBe(false);
    expect((await byName())["Kväll"].items.map((i: any) => i.label)).not.toContain("Släck lampor");
    expect((await a().del("/checklist-items/" + itemId)).statusCode).toBe(204);
    expect((await a().del("/checklist-items/" + itemId)).statusCode).toBe(404);

    expect((await a().patch("/checklists/" + id, { name: "Kvällsrutin" })).json().name).toBe("Kvällsrutin");
    expect((await a().patch("/checklists/" + id, { name: "Morgonmöte" })).statusCode).toBe(409);
    // unused -> deleted
    expect((await a().del("/checklists/" + id)).statusCode).toBe(204);
    expect((await byName("?includeArchived=true"))["Kvällsrutin"]).toBeUndefined();
  });

  it("records completions per date, resets across dates, and archives used checklists on delete", async () => {
    const m = (await byName())["Morgonmöte"];
    const item = m.items[0].id;
    const put = (date: string, completed: boolean) => a().put("/checklists/completions", { itemId: item, date, completed });
    expect((await put("2099-06-01", true)).json()).toEqual({ itemId: item, date: "2099-06-01", completed: true });
    expect((await put("2099-06-01", true)).statusCode).toBe(200); // idempotent
    const doneOn = async (date: string) => (await byName("?date=" + date))["Morgonmöte"].items.find((i: any) => i.id === item).completed;
    expect(await doneOn("2099-06-01")).toBe(true);
    expect(await doneOn("2099-06-02")).toBe(false);
    expect((await put("2099-06-01", false)).json().completed).toBe(false);
    expect((await put("2099-06-01", false)).statusCode).toBe(200);
    expect(await doneOn("2099-06-01")).toBe(false);

    await put("2099-06-01", true);
    expect((await a().del("/checklists/" + m.id)).statusCode).toBe(204);
    expect((await byName())["Morgonmöte"]).toBeUndefined();
    expect((await byName("?includeArchived=true"))["Morgonmöte"].archived).toBe(true);
    expect((await a().patch("/checklists/" + m.id, { archived: false })).json().archived).toBe(false);

    const o = await other();
    expect((await o.put("/checklists/completions", { itemId: item, date: "2099-06-01", completed: true })).statusCode).toBe(404);
    expect((await o.del("/checklists/" + m.id)).statusCode).toBe(404);
    expect((await o.post("/checklists/" + m.id + "/items", { label: "x" })).statusCode).toBe(404);
  });

  it("includes checklists for the date on /today", async () => {
    const m = (await byName())["Morgonmöte"];
    await a().put("/checklists/completions", { itemId: m.items[1].id, date: "2099-06-03", completed: true });
    const t = (await a().get("/today?date=2099-06-03")).json();
    expect(t.checklists.map((c: any) => c.name)).toEqual(["Morgonmöte", "Skiftöverlämning"]);
    expect(t.checklists[0].items.map((i: any) => i.completed)).toEqual([false, true, false]);
    const t2 = (await a().get("/today?date=2099-06-04")).json();
    expect(t2.checklists[0].items.map((i: any) => i.completed)).toEqual([false, false, false]);
  });
});

describe("handoverSummary", () => {
  it("builds a Swedish copy-ready summary", async () => {
    const areas = Object.fromEntries((await a().get("/work-areas")).json().items.map((w: any) => [w.name, w.id]));
    const anna = await emp("Anna");
    await a().post("/shifts", { employeeId: anna.id, startsAt: "2099-07-01T08:00:00+02:00", endsAt: "2099-07-01T16:00:00+02:00", workAreaId: areas["Telefon"] });
    await a().post("/absences", { employeeId: anna.id, kind: "vab", startsOn: "2099-07-01", endsOn: "2099-07-01" });
    const esc = (await a().post("/reminders", { title: "Trasig leverans", remindAt: "2099-07-01T14:30:00+02:00", tag: "escalation", caseId: "CS-77" })).json();
    await a().post("/reminders", { title: "Gammal eskalering", remindAt: "2099-06-30T10:00:00+02:00", tag: "escalation" });
    const doneEsc = (await a().post("/reminders", { title: "Löst", remindAt: "2099-07-01T10:00:00+02:00", tag: "escalation" })).json();
    await a().patch("/reminders/" + doneEsc.id, { done: true });
    await a().post("/reminders", { title: "Framtida", remindAt: "2099-07-02T10:00:00+02:00", tag: "escalation" });
    await a().post("/reminders", { title: "Återuppringning", remindAt: "2099-07-01T10:00:00+02:00", tag: "callback" });

    const h = (await a().get("/today?date=2099-07-01")).json().handoverSummary;
    expect(h.date).toBe("2099-07-01");
    expect(h.understaffedAreas).toEqual(["Telefon", "Chatt", "Mejl", "Back office"]);
    expect(h.absences).toEqual([{ employeeName: "Anna", kind: "vab" }]);
    expect(h.openEscalations.map((e: any) => e.title)).toEqual(["Gammal eskalering", "Trasig leverans"]);
    expect(h.openEscalations[1]).toMatchObject({ id: esc.id, caseId: "CS-77", remindAt: "2099-07-01T12:30:00.000Z" });
    expect(h.text).toBe([
      "Skiftöverlämning onsdag 1 juli",
      "",
      "Underbemannade områden: Telefon, Chatt, Mejl, Back office",
      "",
      "Frånvaro:",
      "- Anna (VAB)",
      "",
      "Öppna eskaleringar:",
      "- Gammal eskalering (10:00)",
      "- CS-77: Trasig leverans (14:30)",
    ].join("\n"));

    const empty = (await a().get("/today?date=2099-07-05")).json().handoverSummary;
    expect(empty.absences).toEqual([]);
  });
});
