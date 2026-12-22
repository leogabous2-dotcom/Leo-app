import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { api, createTestApp, login, OTHER, resetDb } from "./helpers.js";
import { nextAnnual, upcomingAnniversaries, upcomingBirthdays } from "../src/lib/celebrations.js";
import { addDays, localDate } from "../src/lib/time.js";
import { buildCalendar, icsEscape, icsFold } from "../src/lib/ics.js";

let app: FastifyInstance;
let cookie: string;
beforeAll(async () => { app = await createTestApp(); });
afterAll(async () => { await app.close(); });
beforeEach(async () => { await resetDb(app); cookie = await login(app); });
const a = () => api(app, cookie);
const other = async () => api(app, await login(app, OTHER));
const emp = async (name: string, extra: Record<string, unknown> = {}) => {
  const r = await a().post("/employees", { name, ...extra });
  if (r.statusCode !== 201) throw new Error("emp " + r.body);
  return r.json();
};
const today = () => localDate(new Date());

describe("Drop A: birthdays and start dates", () => {
  it("stores birthday (MM-DD) and startDate (YYYY-MM-DD), validates and clears them", async () => {
    const e = await emp("Anna", { birthday: "03-14", startDate: "2020-05-01" });
    expect(e).toMatchObject({ birthday: "03-14", startDate: "2020-05-01" });
    expect(await emp("Bo")).toMatchObject({ birthday: null, startDate: null });
    const leap = await emp("Skott", { birthday: "02-29" });
    expect(leap.birthday).toBe("02-29");

    for (const bad of ["13-01", "02-30", "3-14", "2020-03-14", "00-10", "04-31"]) {
      expect((await a().post("/employees", { name: "X", birthday: bad })).statusCode, bad).toBe(422);
    }
    for (const bad of ["2021-02-29", "03-14", "2020-13-01", "2020-5-1"]) {
      expect((await a().post("/employees", { name: "X", startDate: bad })).statusCode, bad).toBe(422);
    }
    const p = await a().patch("/employees/" + e.id, { birthday: "12-31", startDate: "2021-01-15" });
    expect(p.json()).toMatchObject({ birthday: "12-31", startDate: "2021-01-15" });
    const c = await a().patch("/employees/" + e.id, { birthday: null });
    expect(c.json()).toMatchObject({ birthday: null, startDate: "2021-01-15" });
    const list = (await a().get("/employees")).json().items;
    expect(list.find((x: any) => x.id === leap.id).birthday).toBe("02-29");
    expect((await a().get("/employees/" + e.id)).json().startDate).toBe("2021-01-15");
  });

  it("computes upcoming celebrations with year wrap and leap days", () => {
    expect(nextAnnual("2026-12-20", "01-02")).toEqual({ date: "2027-01-02", daysUntil: 13 });
    expect(nextAnnual("2026-12-20", "12-20")).toEqual({ date: "2026-12-20", daysUntil: 0 });
    expect(nextAnnual("2026-12-20", "12-19")).toEqual({ date: "2027-12-19", daysUntil: 364 });
    expect(nextAnnual("2027-02-27", "02-29")).toEqual({ date: "2027-02-28", daysUntil: 1 });
    expect(nextAnnual("2028-02-27", "02-29")).toEqual({ date: "2028-02-29", daysUntil: 2 });
    const people = [
      { id: "1", name: "Nyår", birthday: "01-02", startDate: "2024-01-05" },
      { id: "2", name: "Långt bort", birthday: "06-01", startDate: "2026-12-25" },
      { id: "3", name: "Ingen", birthday: null, startDate: null },
    ];
    expect(upcomingBirthdays("2026-12-20", people).map((x) => [x.employeeName, x.daysUntil])).toEqual([["Nyår", 13]]);
    // start in 2026 -> 0 years, not an anniversary yet
    expect(upcomingAnniversaries("2026-12-20", people).map((x) => [x.employeeName, x.years, x.daysUntil])).toEqual([["Nyår", 3, 16]].filter(() => false));
    expect(upcomingAnniversaries("2026-12-25", people).map((x) => [x.employeeName, x.years])).toEqual([["Nyår", 3]]);
  });

  it("adds upcomingBirthdays and upcomingAnniversaries (0..14 days) to /today", async () => {
    const d = "2026-12-20";
    await emp("Snart", { birthday: "01-02", startDate: addDays("2023-01-03", 0) });
    await emp("Idag", { birthday: "12-20" });
    await emp("Kant", { birthday: "01-03" }); // 14 days
    await emp("Utanför", { birthday: "01-04" }); // 15 days
    await emp("Nyanställd", { startDate: "2026-12-22" }); // first year is not an anniversary
    const arch = await emp("Arkiverad", { birthday: "12-21" });
    await a().post("/employees/" + arch.id + "/archive");

    const t = (await a().get("/today?date=" + d)).json();
    expect(t.upcomingBirthdays.map((x: any) => [x.employeeName, x.date, x.daysUntil, x.isToday])).toEqual([
      ["Idag", "2026-12-20", 0, true], ["Snart", "2027-01-02", 13, false], ["Kant", "2027-01-03", 14, false],
    ]);
    expect(t.upcomingBirthdays[0]).toMatchObject({ birthday: "12-20" });
    expect(t.upcomingAnniversaries.map((x: any) => [x.employeeName, x.startDate, x.date, x.years, x.daysUntil])).toEqual([
      ["Snart", "2023-01-03", "2027-01-03", 4, 14],
    ]);
  });
});

describe("Drop A: Snabbsvar (response templates)", () => {
  it("seeds 4 Swedish defaults idempotently", async () => {
    expect((await a().get("/templates")).json().items).toEqual([]);
    const s1 = await a().post("/templates/seed");
    expect(s1.statusCode).toBe(200);
    expect(s1.json().seeded).toBe(4);
    expect(s1.json().items).toHaveLength(4);
    expect(s1.json().items.map((t: any) => t.title)).toEqual(["Hälsning", "Vi återkommer", "Eskalering", "Avslut"]);
    const s2 = await a().post("/templates/seed");
    expect(s2.json().seeded).toBe(0);
    expect(s2.json().items).toHaveLength(4);
    // other owner is independent
    expect((await (await other()).post("/templates/seed")).json().seeded).toBe(4);
  });

  it("CRUD, filters, use counter and owner scoping", async () => {
    const c = await a().post("/templates", { title: "Leverans", body: "Ditt paket är på väg.", category: "leverans" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ title: "Leverans", body: "Ditt paket är på väg.", category: "leverans", usageCount: 0, lastUsedAt: null, sortOrder: 0 });
    const g = await a().post("/templates", { title: "Allmänt svar", body: "Leverans sker inom 3 dagar" });
    expect(g.json().category).toBe("general");
    expect((await a().post("/templates", { title: "", body: "x" })).statusCode).toBe(422);
    expect((await a().post("/templates", { title: "x" })).statusCode).toBe(422);

    const titles = async (q = "") => (await a().get("/templates" + q)).json().items.map((t: any) => t.title);
    expect(await titles()).toEqual(["Allmänt svar", "Leverans"]);
    expect(await titles("?category=leverans")).toEqual(["Leverans"]);
    expect(await titles("?q=LEVERANS")).toEqual(["Allmänt svar", "Leverans"]);
    expect(await titles("?q=paket")).toEqual(["Leverans"]);

    const p = await a().patch("/templates/" + c.json().id, { title: "Leveransinfo", sortOrder: -1 });
    expect(p.json()).toMatchObject({ title: "Leveransinfo", sortOrder: -1 });
    expect(await titles()).toEqual(["Leveransinfo", "Allmänt svar"]);

    const u1 = await a().post("/templates/" + c.json().id + "/use");
    expect(u1.json().usageCount).toBe(1);
    expect(u1.json().lastUsedAt).toBeTruthy();
    expect((await a().post("/templates/" + c.json().id + "/use")).json().usageCount).toBe(2);

    const o = await other();
    expect((await o.get("/templates")).json().items).toEqual([]);
    expect((await o.patch("/templates/" + c.json().id, { title: "Hack" })).statusCode).toBe(404);
    expect((await o.post("/templates/" + c.json().id + "/use")).statusCode).toBe(404);
    expect((await o.del("/templates/" + c.json().id)).statusCode).toBe(404);

    expect((await a().del("/templates/" + c.json().id)).statusCode).toBe(204);
    expect((await a().del("/templates/" + c.json().id)).statusCode).toBe(404);
  });
});

describe("Drop A: global search", () => {
  it("searches case-insensitively across all entity types, honours limit and owner scope", async () => {
    const anna = await emp("Annika Leverans", { roleTitle: "Rådgivare" });
    await a().post("/tasks", { title: "Kolla leverans" });
    await a().post("/reminders", { title: "Ring kund", note: "om LEVERANSEN", remindAt: "2026-12-21T09:00:00Z" });
    await a().post("/reminders", { title: "Eskalera", caseId: "LEV-1", remindAt: "2026-12-21T09:00:00Z" });
    await a().post("/notes", { body: "leverans försenad", title: "Logg" });
    await a().post("/templates", { title: "Svar", body: "Din leverans är skickad" });
    const wa = (await a().get("/work-areas")).json().items;
    const areaName: string = wa[0].name;
    await a().post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-01", summary: "Bra hantering av leveransfrågor" });
    await a().post("/tasks", { title: "100% klart" });

    const r = (await a().get("/search?q=leveran")).json();
    expect(r.query).toBe("leveran");
    expect(r.employees.map((e: any) => e.name)).toEqual(["Annika Leverans"]);
    expect(r.employees[0].workAreaIds).toEqual([]);
    expect(r.tasks.map((t: any) => t.title)).toEqual(["Kolla leverans"]);
    expect(r.reminders).toHaveLength(1);
    expect(r.notes).toHaveLength(1);
    expect(r.templates).toHaveLength(1);
    expect(r.coachingSessions).toHaveLength(1);
    expect(r.totalCount).toBe(6);
    expect((await a().get("/search?q=lev-1")).json().reminders).toHaveLength(1);
    expect((await a().get("/search?q=" + encodeURIComponent(areaName.toUpperCase()))).json().workAreas.map((w: any) => w.name)).toContain(areaName);
    // LIKE wildcards are literal
    expect((await a().get("/search?q=" + encodeURIComponent("0%"))).json().tasks.map((t: any) => t.title)).toEqual(["100% klart"]);
    expect((await a().get("/search?q=_")).json().totalCount).toBe(0);

    for (let i = 0; i < 3; i++) await a().post("/notes", { body: "limitord " + i });
    expect((await a().get("/search?q=limitord&limit=2")).json().notes).toHaveLength(2);
    expect((await a().get("/search?q=limitord&limit=0")).statusCode).toBe(422);
    expect((await a().get("/search?q=limitord&limit=51")).statusCode).toBe(422);

    const empty = (await a().get("/search?q=")).json();
    expect(empty).toMatchObject({ totalCount: 0, employees: [], tasks: [], coachingSessions: [] });
    expect((await a().get("/search")).json().totalCount).toBe(0);

    expect((await (await other()).get("/search?q=leveran")).json().totalCount).toBe(0);
    expect((await app.inject({ method: "GET", url: "/api/v1/search?q=a" })).statusCode).toBe(401);
  });
});

describe("Drop A: .ics calendar export", () => {
  const unfold = (s: string) => s.replace(/\r\n[ ]/g, "");

  it("exports reminders by default as valid RFC 5545 with CRLF and escaping", async () => {
    const anna = await emp("Anna");
    await a().post("/reminders", { title: "Ring; kund, nu", note: "Rad 1\nRad 2", employeeId: anna.id, caseId: "Ä-42", remindAt: "2026-12-21T09:00:00Z" });
    await a().post("/reminders", { title: "Lång ".repeat(40) + "åäö", remindAt: "2026-12-22T09:00:00Z" });
    await a().post("/shifts", { employeeId: anna.id, startsAt: "2026-12-21T07:00:00Z", endsAt: "2026-12-21T15:00:00Z" });

    const r = await a().get("/calendar/export.ics");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("text/calendar; charset=utf-8");
    const body = r.body;
    expect(body.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(body.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(body.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    for (const line of body.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    const u = unfold(body);
    expect(u.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(u).toContain("SUMMARY:Uppföljning: Ring\\; kund\\, nu");
    expect(u).toContain("DESCRIPTION:Rad 1\\nRad 2\\nÄrende: Ä-42\\nMedarbetare: Anna");
    expect(u).toContain("DTSTART:20261221T090000Z");
    expect(u).toContain("BEGIN:VALARM");
    expect(u).not.toContain("Pass:");
    expect(u).toContain("SUMMARY:Uppföljning: " + "Lång ".repeat(40) + "åäö");
  });

  it("supports include=shifts,birthdays and from/to filters", async () => {
    const anna = await emp("Anna", { birthday: "01-02", startDate: "2022-06-10" });
    await emp("Gammal", { birthday: "06-15" }).then(async (e) => a().post("/employees/" + e.id + "/archive"));
    await a().post("/reminders", { title: "Inom", remindAt: "2026-12-21T09:00:00Z" });
    await a().post("/reminders", { title: "Utanför", remindAt: "2027-02-01T09:00:00Z" });
    const area = (await a().get("/work-areas")).json().items[0];
    await a().post("/shifts", { employeeId: anna.id, startsAt: "2026-12-21T07:00:00Z", endsAt: "2026-12-21T15:00:00Z", workAreaId: area.id, location: "Kontoret" });
    await a().post("/shifts", { employeeId: anna.id, startsAt: "2027-03-01T07:00:00Z", endsAt: "2027-03-01T15:00:00Z" });

    const only = unfold((await a().get("/calendar/export.ics?from=2026-12-01&to=2026-12-31")).body);
    expect(only).toContain("SUMMARY:Uppföljning: Inom");
    expect(only).not.toContain("Utanför");

    const all = unfold((await a().get("/calendar/export.ics?include=reminders,shifts,birthdays&from=2026-12-01&to=2027-01-31")).body);
    expect(all).toContain("BEGIN:VTIMEZONE");
    expect(all).toContain("DTSTART;TZID=Europe/Stockholm:20261221T080000");
    expect(all).toContain("SUMMARY:Pass: Anna (" + area.name + ")");
    expect(all).not.toContain("20270301T080000");
    expect(all).toContain("SUMMARY:Födelsedag: Anna");
    expect(all).toContain("DTSTART;VALUE=DATE:20270102");
    expect(all).not.toContain("Gammal");
    expect(all).not.toContain("Årsdag: Anna"); // June is outside the range

    const ann = unfold((await a().get("/calendar/export.ics?include=birthdays&from=2027-06-01&to=2027-06-30")).body);
    expect(ann).toContain("SUMMARY:Årsdag: Anna (5 år)");
    expect(ann).not.toContain("Födelsedag: Anna"); // January birthday outside June
    expect(ann).not.toContain("Gammal"); // archived employees are skipped
    expect(ann).not.toContain("Uppföljning");
    expect(ann).not.toContain("BEGIN:VTIMEZONE");

    // first year after start is not an anniversary
    const first = unfold((await a().get("/calendar/export.ics?include=birthdays&from=2022-06-01&to=2022-06-30")).body);
    expect(first).not.toContain("Årsdag");

    expect((await a().get("/calendar/export.ics?include=foo")).statusCode).toBe(422);
    expect((await a().get("/calendar/export.ics?from=2026-12-31&to=2026-12-01")).statusCode).toBe(422);
    expect((await a().get("/calendar/export.ics?from=igår")).statusCode).toBe(422);
    expect(unfold((await (await other()).get("/calendar/export.ics?include=reminders,shifts,birthdays")).body)).not.toContain("Anna");
  });

  it("escapes and folds text correctly", () => {
    expect(icsEscape("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
    const folded = icsFold("SUMMARY:" + "ö".repeat(60));
    for (const l of folded.split("\r\n")) expect(Buffer.byteLength(l, "utf8")).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe("SUMMARY:" + "ö".repeat(60));
    expect(buildCalendar(["A", "B"])).toBe("A\r\nB\r\n");
  });
});

describe("Drop B: coaching & QA log", () => {
  it("CRUD with filters, validation and owner scoping", async () => {
    const anna = await emp("Anna");
    const bo = await emp("Bo");
    const area = (await a().get("/work-areas")).json().items[0];
    const c = await a().post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-10", caseId: "C-1", workAreaId: area.id, qaScore: 85, summary: "Bra samtal", strengths: "Empati", actionItems: "Fråga mer" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ employeeId: anna.id, sessionDate: "2026-12-10", caseId: "C-1", workAreaId: area.id, qaScore: 85, summary: "Bra samtal", strengths: "Empati", actionItems: "Fråga mer" });
    await a().post("/coaching", { employeeId: bo.id, sessionDate: "2026-11-01", summary: "Bos session" });
    await a().post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-15", summary: "Senare" });

    const sums = async (q = "") => (await a().get("/coaching" + q)).json().items.map((x: any) => x.summary);
    expect(await sums()).toEqual(["Senare", "Bra samtal", "Bos session"]);
    expect(await sums("?employeeId=" + anna.id)).toEqual(["Senare", "Bra samtal"]);
    expect(await sums("?from=2026-12-01&to=2026-12-12")).toEqual(["Bra samtal"]);
    expect((await a().get("/coaching")).json().nextCursor).toBeNull();

    expect((await a().post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-10", summary: "x", qaScore: 101 })).statusCode).toBe(422);
    expect((await a().post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-10", summary: "x", qaScore: -1 })).statusCode).toBe(422);
    expect((await a().post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-10", summary: "x", qaScore: 50.5 })).statusCode).toBe(422);
    expect((await a().post("/coaching", { employeeId: anna.id, sessionDate: "10/12/2026", summary: "x" })).statusCode).toBe(422);
    expect((await a().post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-10", summary: " " })).statusCode).toBe(422);

    const p = await a().patch("/coaching/" + c.json().id, { qaScore: null, summary: "Uppdaterad", employeeId: bo.id });
    expect(p.json()).toMatchObject({ qaScore: null, summary: "Uppdaterad", employeeId: bo.id, strengths: "Empati" });
    expect((await a().get("/coaching/" + c.json().id)).json().summary).toBe("Uppdaterad");

    const o = await other();
    const ox = (await o.post("/employees", { name: "Other emp" })).json();
    expect((await o.post("/coaching", { employeeId: anna.id, sessionDate: "2026-12-10", summary: "x" })).statusCode).toBe(422);
    expect((await a().post("/coaching", { employeeId: ox.id, sessionDate: "2026-12-10", summary: "x" })).statusCode).toBe(422);
    expect((await o.get("/coaching")).json().items).toEqual([]);
    expect((await o.get("/coaching/" + c.json().id)).statusCode).toBe(404);
    expect((await o.patch("/coaching/" + c.json().id, { summary: "h" })).statusCode).toBe(404);
    expect((await o.del("/coaching/" + c.json().id)).statusCode).toBe(404);
    expect((await a().patch("/coaching/" + c.json().id, { employeeId: ox.id })).statusCode).toBe(422);

    expect((await a().del("/coaching/" + c.json().id)).statusCode).toBe(204);
    expect((await a().del("/coaching/" + c.json().id)).statusCode).toBe(404);
  });
});

describe("Drop B: KPI log", () => {
  it("CRUD, per-agent and team scope, filters and validation", async () => {
    const anna = await emp("Anna");
    const area = (await a().get("/work-areas")).json().items[0];
    const team = await a().post("/kpis", { entryDate: "2026-12-10", csat: 82.5, ahtSeconds: 300, fcrPercent: 70, volume: 120, notes: "Team" });
    expect(team.statusCode).toBe(201);
    expect(team.json()).toMatchObject({ entryDate: "2026-12-10", employeeId: null, workAreaId: null, csat: 82.5, ahtSeconds: 300, fcrPercent: 70, volume: 120, notes: "Team" });
    const agent = await a().post("/kpis", { entryDate: "2026-12-11", employeeId: anna.id, workAreaId: area.id, csat: 90 });
    expect(agent.json()).toMatchObject({ employeeId: anna.id, workAreaId: area.id, csat: 90, ahtSeconds: null });

    const dates = async (q = "") => (await a().get("/kpis" + q)).json().items.map((k: any) => k.entryDate);
    expect(await dates()).toEqual(["2026-12-10", "2026-12-11"]);
    expect(await dates("?scope=team")).toEqual(["2026-12-10"]);
    expect(await dates("?scope=agent")).toEqual(["2026-12-11"]);
    expect(await dates("?employeeId=" + anna.id)).toEqual(["2026-12-11"]);
    expect(await dates("?workAreaId=" + area.id)).toEqual(["2026-12-11"]);
    expect(await dates("?from=2026-12-11")).toEqual(["2026-12-11"]);
    expect(await dates("?to=2026-12-10")).toEqual(["2026-12-10"]);
    expect((await a().get("/kpis?scope=other")).statusCode).toBe(422);

    for (const bad of [{ csat: 101 }, { csat: -1 }, { fcrPercent: 150 }, { ahtSeconds: -1 }, { volume: -5 }, { ahtSeconds: 1.5 }]) {
      expect((await a().post("/kpis", { entryDate: "2026-12-10", ...bad })).statusCode, JSON.stringify(bad)).toBe(422);
    }
    expect((await a().post("/kpis", { entryDate: "2026-02-30" })).statusCode).toBe(422);

    const p = await a().patch("/kpis/" + agent.json().id, { employeeId: null, csat: 88.25 });
    expect(p.json()).toMatchObject({ employeeId: null, csat: 88.25, workAreaId: area.id });
    expect((await a().get("/kpis/" + agent.json().id)).json().csat).toBe(88.25);

    const o = await other();
    expect((await o.get("/kpis")).json().items).toEqual([]);
    expect((await o.post("/kpis", { entryDate: "2026-12-10", employeeId: anna.id })).statusCode).toBe(422);
    expect((await o.get("/kpis/" + team.json().id)).statusCode).toBe(404);
    expect((await o.patch("/kpis/" + team.json().id, { csat: 1 })).statusCode).toBe(404);
    expect((await o.del("/kpis/" + team.json().id)).statusCode).toBe(404);

    expect((await a().del("/kpis/" + team.json().id)).statusCode).toBe(204);
    expect((await a().del("/kpis/" + team.json().id)).statusCode).toBe(404);
  });

  it("summarises current vs previous windows with trend deltas", async () => {
    const anna = await emp("Anna");
    // current 7-day window ending 2026-12-20: 2026-12-14..2026-12-20; previous: 2026-12-07..2026-12-13
    await a().post("/kpis", { entryDate: "2026-12-20", csat: 90, ahtSeconds: 280, fcrPercent: 80, volume: 100 });
    await a().post("/kpis", { entryDate: "2026-12-14", csat: 80, ahtSeconds: 320, volume: 50, employeeId: anna.id });
    await a().post("/kpis", { entryDate: "2026-12-13", csat: 70, ahtSeconds: 350, fcrPercent: 60, volume: 40 });
    await a().post("/kpis", { entryDate: "2026-12-07", csat: 74 });
    await a().post("/kpis", { entryDate: "2026-12-06", csat: 10 }); // outside both windows

    const s = (await a().get("/kpis/summary?days=7&to=2026-12-20")).json();
    expect(s.days).toBe(7);
    expect(s.current).toEqual({ from: "2026-12-14", to: "2026-12-20", count: 2 });
    expect(s.previous).toEqual({ from: "2026-12-07", to: "2026-12-13", count: 2 });
    expect(s.csat).toEqual({ current: 85, previous: 72, delta: 13 });
    expect(s.ahtSeconds).toEqual({ current: 300, previous: 350, delta: -50 });
    expect(s.fcrPercent).toEqual({ current: 80, previous: 60, delta: 20 });
    expect(s.volume).toEqual({ current: 75, previous: 40, delta: 35 });
    expect(s.volumeTotal).toEqual({ current: 150, previous: 40 });

    const agent = (await a().get("/kpis/summary?days=7&to=2026-12-20&employeeId=" + anna.id)).json();
    expect(agent.csat).toEqual({ current: 80, previous: null, delta: null });
    const team = (await a().get("/kpis/summary?days=7&to=2026-12-20&scope=team")).json();
    expect(team.csat.current).toBe(90);

    const m = (await a().get("/kpis/summary?days=30&to=2026-12-20")).json();
    expect(m.current).toMatchObject({ from: "2026-11-21", count: 5 });
    const def = (await a().get("/kpis/summary")).json();
    expect(def.days).toBe(7);
    expect(def.current.to).toBe(today());
    expect((await a().get("/kpis/summary?days=0")).statusCode).toBe(422);
    expect((await (await other()).get("/kpis/summary?days=7&to=2026-12-20")).json().current.count).toBe(0);
  });
});

describe("Drop B: onboarding checklists", () => {
  it("seeds defaults idempotently, adds, toggles, edits and deletes items", async () => {
    const anna = await emp("Anna");
    expect((await a().get("/employees/" + anna.id + "/onboarding")).json()).toEqual({ items: [], completedCount: 0, totalCount: 0, percentComplete: 0 });
    const s = await a().post("/employees/" + anna.id + "/onboarding/seed");
    expect(s.statusCode).toBe(200);
    expect(s.json().seeded).toBe(9);
    expect(s.json().totalCount).toBe(9);
    expect(s.json().items[0]).toMatchObject({ title: "Välkomstsamtal och rundtur", completed: false, completedAt: null, employeeId: anna.id });
    const s2 = (await a().post("/employees/" + anna.id + "/onboarding/seed")).json();
    expect(s2.seeded).toBe(0);
    expect(s2.totalCount).toBe(9);

    const c = await a().post("/employees/" + anna.id + "/onboarding", { title: "Egen punkt", category: "extra", dueDayOffset: 5, sortOrder: -1 });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ title: "Egen punkt", category: "extra", dueDayOffset: 5, sortOrder: -1, completed: false });
    expect((await a().post("/employees/" + anna.id + "/onboarding", { title: "" })).statusCode).toBe(422);
    let l = (await a().get("/employees/" + anna.id + "/onboarding")).json();
    expect(l.items[0].title).toBe("Egen punkt");
    expect(l.totalCount).toBe(10);

    const t = await a().patch("/onboarding/" + c.json().id, { completed: true });
    expect(t.json().completed).toBe(true);
    expect(t.json().completedAt).toBeTruthy();
    const again = await a().patch("/onboarding/" + c.json().id, { completed: true });
    expect(again.json().completedAt).toBe(t.json().completedAt);
    l = (await a().get("/employees/" + anna.id + "/onboarding")).json();
    expect(l).toMatchObject({ completedCount: 1, totalCount: 10, percentComplete: 10 });
    const e = await a().patch("/onboarding/" + c.json().id, { title: "Ändrad", completed: false });
    expect(e.json()).toMatchObject({ title: "Ändrad", completed: false, completedAt: null });

    expect((await a().del("/onboarding/" + c.json().id)).statusCode).toBe(204);
    expect((await a().del("/onboarding/" + c.json().id)).statusCode).toBe(404);
    expect((await a().get("/employees/" + anna.id + "/onboarding")).json().totalCount).toBe(9);

    const o = await other();
    const item = (await a().get("/employees/" + anna.id + "/onboarding")).json().items[0];
    expect((await o.get("/employees/" + anna.id + "/onboarding")).statusCode).toBe(404);
    expect((await o.post("/employees/" + anna.id + "/onboarding", { title: "x" })).statusCode).toBe(404);
    expect((await o.post("/employees/" + anna.id + "/onboarding/seed")).statusCode).toBe(404);
    expect((await o.patch("/onboarding/" + item.id, { completed: true })).statusCode).toBe(404);
    expect((await o.del("/onboarding/" + item.id)).statusCode).toBe(404);
    expect((await a().get("/employees/00000000-0000-4000-8000-000000000000/onboarding")).statusCode).toBe(404);
  });
});

describe("Release 2 in OpenAPI", () => {
  it("documents the new endpoints", async () => {
    const doc = (await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json();
    for (const p of ["/templates", "/templates/seed", "/templates/{id}/use", "/search", "/calendar/export.ics", "/coaching", "/kpis", "/kpis/summary", "/employees/{id}/onboarding", "/onboarding/{itemId}"]) {
      expect(doc.paths[p], p).toBeTruthy();
    }
    expect(doc.components.schemas.Employee.properties.startDate).toBeTruthy();
    expect(doc.components.schemas.Today.properties.upcomingAnniversaries).toBeTruthy();
  });
});
