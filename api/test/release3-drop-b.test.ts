import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { api, createTestApp, login, OTHER, resetDb } from "./helpers.js";
import { isoWeekOf, mondayOf } from "../src/lib/week.js";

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
// ISO week 51 of 2026: Mon 14 Dec - Sun 20 Dec.
const MON = "2026-12-14";
const at = (d: string, hm = "10:00") => new Date(d + "T" + hm + ":00+01:00").toISOString();

describe("week helpers", () => {
  it("finds Mondays and ISO week numbers", () => {
    expect(mondayOf("2026-12-20")).toBe(MON);
    expect(mondayOf(MON)).toBe(MON);
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
    expect(isoWeekOf(MON)).toEqual({ isoWeek: 51, isoYear: 2026 });
    expect(isoWeekOf("2027-01-01")).toEqual({ isoWeek: 53, isoYear: 2026 });
    expect(isoWeekOf("2024-12-30")).toEqual({ isoWeek: 1, isoYear: 2025 });
  });
});

describe("Drop 3B: Team-puls", () => {
  it("upserts one pulse per date, lists, clears", async () => {
    expect((await a().get("/team-pulses/2026-12-16")).json()).toBeNull();
    const p = await a().put("/team-pulses/2026-12-16", { mood: "calm" });
    expect(p.statusCode).toBe(200);
    expect(p.json()).toMatchObject({ date: "2026-12-16", mood: "calm", note: null });
    const p2 = await a().put("/team-pulses/2026-12-16", { mood: "busy", note: "Kö hela dagen" });
    expect(p2.json()).toMatchObject({ id: p.json().id, mood: "busy", note: "Kö hela dagen" });
    // omitted note is kept
    expect((await a().put("/team-pulses/2026-12-16", { mood: "normal" })).json()).toMatchObject({ mood: "normal", note: "Kö hela dagen" });
    expect((await a().put("/team-pulses/2026-12-16", { mood: "normal", note: null })).json().note).toBeNull();
    await a().put("/team-pulses/2026-12-18", { mood: "calm" });
    expect((await a().get("/team-pulses")).json().items.map((x: any) => x.date)).toEqual(["2026-12-16", "2026-12-18"]);
    expect((await a().get("/team-pulses?from=2026-12-17")).json().items).toHaveLength(1);
    expect((await a().put("/team-pulses/2026-12-16", { mood: "hectic" })).statusCode).toBe(422);
    expect((await a().put("/team-pulses/igår", { mood: "calm" })).statusCode).toBe(422);

    const o = await other();
    expect((await o.get("/team-pulses/2026-12-16")).json()).toBeNull();
    expect((await o.get("/team-pulses")).json().items).toEqual([]);
    await o.del("/team-pulses/2026-12-16");
    expect((await a().get("/team-pulses/2026-12-16")).json().mood).toBe("normal");

    expect((await a().del("/team-pulses/2026-12-16")).statusCode).toBe(204);
    expect((await a().del("/team-pulses/2026-12-16")).statusCode).toBe(204);
    expect((await a().get("/team-pulses/2026-12-16")).json()).toBeNull();
  });
});

describe("Drop 3B: Kundtrender", () => {
  it("CRUD, weekly counts with +1/delta, reset, top and history", async () => {
    const lev = (await a().post("/contact-trends", { label: "Leveransförsening" })).json();
    const inl = (await a().post("/contact-trends", { label: "Inloggningsfel" })).json();
    expect(lev).toMatchObject({ label: "Leveransförsening", workAreaId: null, archived: false, sortOrder: 0 });
    expect((await a().post("/contact-trends", { label: "" })).statusCode).toBe(422);

    for (let i = 0; i < 3; i++) expect((await a().post("/contact-trends/" + lev.id + "/increment", { weekStart: "2026-12-16" })).statusCode).toBe(200);
    await a().post("/contact-trends/" + inl.id + "/increment", { weekStart: MON, delta: 5 });
    const corr = await a().post("/contact-trends/" + inl.id + "/increment", { weekStart: MON, delta: -2 });
    expect(corr.json()).toMatchObject({ count: 3, previousCount: 0, delta: 3 });
    expect((await a().post("/contact-trends/" + inl.id + "/increment", { weekStart: MON, delta: -50 })).json().count).toBe(0);
    await a().post("/contact-trends/" + inl.id + "/increment", { weekStart: MON, delta: 3 });
    // previous week
    await a().post("/contact-trends/" + lev.id + "/increment", { weekStart: "2026-12-09", delta: 1 });

    const w = (await a().get("/contact-trends?weekStart=2026-12-20")).json();
    expect(w).toMatchObject({ weekStart: MON, previousWeekStart: "2026-12-07", isoWeek: 51, isoYear: 2026, total: 6 });
    expect(w.items.map((t: any) => [t.label, t.count, t.previousCount, t.delta])).toEqual([["Inloggningsfel", 3, 0, 3], ["Leveransförsening", 3, 1, 2]]);
    const prev = (await a().get("/contact-trends?weekStart=2026-12-07")).json();
    expect(prev.items.map((t: any) => [t.label, t.count])).toEqual([["Inloggningsfel", 0], ["Leveransförsening", 1]]);

    const top = (await a().get("/contact-trends/top?weekStart=" + MON + "&limit=1")).json();
    expect(top.items).toHaveLength(1);

    const p = await a().patch("/contact-trends/" + inl.id, { label: "Inloggning", archived: true });
    expect(p.json()).toMatchObject({ label: "Inloggning", archived: true });
    expect((await a().get("/contact-trends?weekStart=" + MON)).json().items.map((t: any) => t.label)).toEqual(["Leveransförsening"]);
    expect((await a().get("/contact-trends?weekStart=" + MON + "&includeArchived=true")).json().items).toHaveLength(2);

    const rs = await a().post("/contact-trends/reset-week", { weekStart: MON });
    expect(rs.json().weekStart).toBe(MON);
    expect((await a().get("/contact-trends?weekStart=" + MON + "&includeArchived=true")).json().total).toBe(0);
    expect((await a().get("/contact-trends?weekStart=2026-12-07")).json().total).toBe(1); // history kept

    const o = await other();
    expect((await o.get("/contact-trends")).json().items).toEqual([]);
    expect((await o.patch("/contact-trends/" + lev.id, { label: "x" })).statusCode).toBe(404);
    expect((await o.post("/contact-trends/" + lev.id + "/increment", {})).statusCode).toBe(404);
    expect((await o.del("/contact-trends/" + lev.id)).statusCode).toBe(404);

    expect((await a().del("/contact-trends/" + lev.id)).statusCode).toBe(204);
    expect((await a().del("/contact-trends/" + lev.id)).statusCode).toBe(404);
  });
});

describe("Drop 3B: Eskaleringskontakter", () => {
  it("CRUD, filters and owner scoping", async () => {
    const c = await a().post("/escalation-contacts", { name: "Teknikjour", area: "Teknik", contact: "08-123 45 67", notes: "Dygnet runt" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ name: "Teknikjour", area: "Teknik", contact: "08-123 45 67", notes: "Dygnet runt", sortOrder: 0 });
    await a().post("/escalation-contacts", { name: "Faktura", area: "Faktura", contact: "faktura@example.com" });
    await a().post("/escalation-contacts", { name: "Drift", area: "teknik", contact: "Teams: Drift" });
    const names = async (q = "") => (await a().get("/escalation-contacts" + q)).json().items.map((x: any) => x.name);
    expect(await names()).toEqual(["Drift", "Faktura", "Teknikjour"]);
    expect(await names("?area=TEKNIK")).toEqual(["Drift", "Teknikjour"]);
    expect(await names("?q=dygnet")).toEqual(["Teknikjour"]);
    expect(await names("?q=example")).toEqual(["Faktura"]);
    expect((await a().post("/escalation-contacts", { name: "x", area: "", contact: "y" })).statusCode).toBe(422);
    const p = await a().patch("/escalation-contacts/" + c.json().id, { sortOrder: -1, notes: null });
    expect(p.json()).toMatchObject({ sortOrder: -1, notes: null });
    expect((await names())[0]).toBe("Teknikjour");
    expect((await a().get("/escalation-contacts/" + c.json().id)).json().name).toBe("Teknikjour");

    const o = await other();
    expect((await o.get("/escalation-contacts")).json().items).toEqual([]);
    expect((await o.get("/escalation-contacts/" + c.json().id)).statusCode).toBe(404);
    expect((await o.patch("/escalation-contacts/" + c.json().id, { name: "x" })).statusCode).toBe(404);
    expect((await o.del("/escalation-contacts/" + c.json().id)).statusCode).toBe(404);
    expect((await a().del("/escalation-contacts/" + c.json().id)).statusCode).toBe(204);
    expect((await a().del("/escalation-contacts/" + c.json().id)).statusCode).toBe(404);
  });
});

describe("Drop 3B: Snabbfångst", () => {
  it("captures, inbox list, dismiss/restore, convert and delete", async () => {
    const c1 = await a().post("/quick-captures", { text: "Ring leverantören om returen" });
    expect(c1.statusCode).toBe(201);
    expect(c1.json()).toMatchObject({ text: "Ring leverantören om returen", status: "inbox", convertedTo: null });
    const c2 = (await a().post("/quick-captures", { text: "Beställ headset" })).json();
    const c3 = (await a().post("/quick-captures", { text: "Idé: ny mall" })).json();
    const c4 = (await a().post("/quick-captures", { text: "Länka befintlig" })).json();
    expect((await a().post("/quick-captures", { text: "  " })).statusCode).toBe(422);
    expect((await a().get("/quick-captures")).json().items).toHaveLength(4);

    expect((await a().post("/quick-captures/" + c2.id + "/dismiss")).json().status).toBe("dismissed");
    expect((await a().get("/quick-captures")).json().items).toHaveLength(3);
    expect((await a().get("/quick-captures?status=dismissed")).json().items.map((x: any) => x.id)).toEqual([c2.id]);
    expect((await a().post("/quick-captures/" + c2.id + "/restore")).json().status).toBe("inbox");
    expect((await a().patch("/quick-captures/" + c2.id, { text: "Beställ två headset", status: "dismissed" })).json()).toMatchObject({ text: "Beställ två headset", status: "dismissed" });

    // convert by creating
    const r = await a().post("/quick-captures/" + c1.json().id + "/convert", { type: "reminder", remindAt: at("2026-12-17") });
    expect(r.statusCode).toBe(200);
    expect(r.json().capture).toMatchObject({ status: "converted", convertedTo: { type: "reminder", id: r.json().created.id } });
    expect(r.json().created).toMatchObject({ title: "Ring leverantören om returen", remindAt: at("2026-12-17") });
    const t = await a().post("/quick-captures/" + c3.id + "/convert", { type: "task" });
    expect(t.json().created.title).toBe("Idé: ny mall");
    expect((await a().get("/tasks/" + t.json().created.id)).statusCode).toBe(200);
    // default reminder time when omitted
    const c5 = (await a().post("/quick-captures", { text: "Standardtid" })).json();
    const d = await a().post("/quick-captures/" + c5.id + "/convert", { type: "reminder" });
    expect(new Date(d.json().created.remindAt).getTime()).toBeGreaterThan(Date.now());

    // convert by linking an existing note
    const note = (await a().post("/notes", { body: "Länka befintlig" })).json();
    const l = await a().post("/quick-captures/" + c4.id + "/convert", { type: "note", id: note.id });
    expect(l.json().capture.convertedTo).toEqual({ type: "note", id: note.id });
    expect(l.json().created).toBeNull();
    expect((await a().post("/quick-captures/" + c4.id + "/convert", { type: "note" })).statusCode).toBe(422);
    expect((await a().post("/quick-captures/" + c4.id + "/dismiss")).statusCode).toBe(422);
    const c6 = (await a().post("/quick-captures", { text: "x" })).json();
    expect((await a().post("/quick-captures/" + c6.id + "/convert", { type: "note", id: "00000000-0000-4000-8000-000000000000" })).statusCode).toBe(422);
    expect((await a().post("/quick-captures/" + c6.id + "/convert", { type: "event" })).statusCode).toBe(422);

    expect((await a().get("/quick-captures?status=converted")).json().items).toHaveLength(4);
    expect((await a().get("/quick-captures?status=all")).json().items).toHaveLength(6);

    const o = await other();
    expect((await o.get("/quick-captures?status=all")).json().items).toEqual([]);
    expect((await o.get("/quick-captures/" + c6.id)).statusCode).toBe(404);
    expect((await o.post("/quick-captures/" + c6.id + "/convert", { type: "note" })).statusCode).toBe(404);
    expect((await o.del("/quick-captures/" + c6.id)).statusCode).toBe(404);
    expect((await a().del("/quick-captures/" + c6.id)).statusCode).toBe(204);
  });
});

describe("Drop 3B: /today and /search additions", () => {
  it("adds inboxCount and teamPulseToday to /today", async () => {
    let t = (await a().get("/today?date=2026-12-16")).json();
    expect(t.inboxCount).toBe(0);
    expect(t.teamPulseToday).toBeNull();
    await a().post("/quick-captures", { text: "a" });
    const b = (await a().post("/quick-captures", { text: "b" })).json();
    await a().post("/quick-captures/" + b.id + "/dismiss");
    await a().put("/team-pulses/2026-12-16", { mood: "busy", note: "Hektiskt" });
    t = (await a().get("/today?date=2026-12-16")).json();
    expect(t.inboxCount).toBe(1);
    expect(t.teamPulseToday).toMatchObject({ date: "2026-12-16", mood: "busy", note: "Hektiskt" });
    expect((await a().get("/today?date=2026-12-17")).json().teamPulseToday).toBeNull();
    expect((await (await other()).get("/today?date=2026-12-16")).json()).toMatchObject({ inboxCount: 0, teamPulseToday: null });
  });

  it("searches contact trends, contacts and quick captures", async () => {
    await a().post("/contact-trends", { label: "Leveransförsening" });
    await a().post("/escalation-contacts", { name: "Logistik", area: "Logistik", contact: "leverans@example.com" });
    await a().post("/quick-captures", { text: "Kolla leveransen" });
    const r = (await a().get("/search?q=leverans")).json();
    expect(r.contactTrends.map((x: any) => x.label)).toEqual(["Leveransförsening"]);
    expect(r.escalationContacts.map((x: any) => x.name)).toEqual(["Logistik"]);
    expect(r.quickCaptures.map((x: any) => x.text)).toEqual(["Kolla leveransen"]);
    expect(r.totalCount).toBe(3);
    const e = (await a().get("/search")).json();
    expect(e).toMatchObject({ contactTrends: [], escalationContacts: [], quickCaptures: [] });
    expect((await (await other()).get("/search?q=leverans")).json().totalCount).toBe(0);
  });
});

describe("Drop 3B: Veckorapport", () => {
  it("aggregates the ISO week and builds Swedish summary text", async () => {
    const anna = await emp("Anna", { lastOneOnOneOn: "2026-12-01" });
    const bo = await emp("Bo", { lastOneOnOneOn: "2026-12-18" });
    await a().post("/absences", { employeeId: anna.id, kind: "sick", startsOn: "2026-12-15", endsOn: "2026-12-16" });
    await a().post("/absences", { employeeId: bo.id, kind: "sick", startsOn: "2026-12-18", endsOn: "2026-12-18" });
    await a().post("/absences", { employeeId: bo.id, kind: "vab", startsOn: "2026-12-20", endsOn: "2026-12-21" });
    await a().post("/absences", { employeeId: bo.id, kind: "vacation", startsOn: "2026-12-01", endsOn: "2026-12-02" }); // outside

    // reminders: createdAt is "now" in real time, so set it directly for deterministic weeks
    const mk = async (body: Record<string, unknown>, created: string) => {
      const r = (await a().post("/reminders", body)).json();
      await app.db.execute(sql.raw("update reminders set created_at = '" + created + "' where id = '" + r.id + "'"));
      return r;
    };
    const e1 = await mk({ title: "Esk 1", tag: "escalation", remindAt: at("2026-12-16") }, at("2026-12-15"));
    await mk({ title: "Esk 2", tag: "escalation", remindAt: at("2026-12-30") }, at("2026-12-17"));
    await mk({ title: "Esk gammal", tag: "escalation", remindAt: at("2026-12-02") }, at("2026-12-01"));
    const done = await mk({ title: "Klar", remindAt: at("2026-12-16") }, at("2026-12-15"));
    await app.db.execute(sql.raw("update reminders set done = true, completed_at = '" + at("2026-12-16") + "' where id = '" + done.id + "'"));
    const oo = await mk({ title: "1:1 Bo", tag: "one_on_one", employeeId: bo.id, remindAt: at("2026-12-18") }, at("2026-12-15"));
    await app.db.execute(sql.raw("update reminders set done = true, completed_at = '" + at("2026-12-18") + "' where id = '" + oo.id + "'"));
    await mk({ title: "Försenad", remindAt: at("2026-12-15") }, at("2026-12-14"));
    void e1;

    await a().post("/kpis", { entryDate: "2026-12-16", csat: 91, fcrPercent: 78, ahtSeconds: 372 });
    await a().post("/kpis", { entryDate: "2026-12-09", csat: 89, fcrPercent: 79 });
    const inc = (await a().post("/incidents", { title: "Inloggning nere", startedAt: at("2026-12-16", "09:15") })).json();
    await a().post("/incidents/" + inc.id + "/resolve", { resolvedAt: at("2026-12-16", "11:40") });
    const lev = (await a().post("/contact-trends", { label: "Leveransförsening" })).json();
    const inf = (await a().post("/contact-trends", { label: "Inloggningsfel" })).json();
    await a().post("/contact-trends/" + lev.id + "/increment", { weekStart: MON, delta: 14 });
    await a().post("/contact-trends/" + inf.id + "/increment", { weekStart: MON, delta: 9 });
    await a().put("/team-pulses/2026-12-14", { mood: "calm" });
    await a().put("/team-pulses/2026-12-15", { mood: "normal" });
    await a().put("/team-pulses/2026-12-16", { mood: "busy" });
    await a().put("/team-pulses/2026-12-07", { mood: "busy" });

    const r = await a().get("/reports/weekly?date=2026-12-17");
    expect(r.statusCode).toBe(200);
    const w = r.json();
    expect(w).toMatchObject({ weekStart: MON, weekEnd: "2026-12-20", isoWeek: 51, isoYear: 2026 });
    expect(w.absences).toEqual({ total: 3, byKind: { sick: 2, vab: 1 } });
    expect(w.escalations).toEqual({ opened: 2, open: 3 });
    expect(w.followUps.completed).toBe(2);
    expect(w.oneOnOnes.completed).toBe(1);
    expect(w.oneOnOnes.waiting.map((x: any) => x.employeeName)).toEqual(["Anna"]);
    expect(w.kpis.csat).toEqual({ current: 91, previous: 89, delta: 2 });
    expect(w.kpis.fcrPercent).toEqual({ current: 78, previous: 79, delta: -1 });
    expect(w.kpis.ahtSeconds.current).toBe(372);
    expect(w.incidents).toEqual([{ id: inc.id, title: "Inloggning nere", startedAt: at("2026-12-16", "09:15"), resolvedAt: at("2026-12-16", "11:40"), durationMinutes: 145 }]);
    expect(w.contactTrends.map((t: any) => [t.label, t.count])).toEqual([["Leveransförsening", 14], ["Inloggningsfel", 9]]);
    expect(w.teamPulse).toEqual({ calm: 1, normal: 1, busy: 1 });

    const lines: string[] = w.summaryText.split("\n");
    expect(lines[0]).toBe("Veckorapport v. 51 (14 dec–20 dec)");
    expect(lines).toContain("Frånvaro: 3 tillfällen (Sjuk 2, VAB 1)");
    expect(lines).toContain("Eskaleringar: 2 öppnade, 3 öppna");
    expect(lines).toContain("1:1: 1 genomförda, Anna väntar på 1:1");
    expect(lines).toContain("KPI: CSAT 91 % (↑2), FCR 78 % (↓1), AHT 6:12");
    expect(lines).toContain("Driftstörningar: 1 (Inloggning nere, 2 h 25 min)");
    expect(lines).toContain("Kundtrender: Leveransförsening 14, Inloggningsfel 9");
    expect(lines).toContain("Team-puls: Lugnt 1 · Normalt 1 · Hektiskt 1");
    expect(lines.find((l) => l.startsWith("Uppföljningar:"))).toMatch(/^Uppföljningar: 2 klara, \d+ öppna, \d+ försenad$/);

    expect((await a().get("/reports/weekly?weekStart=" + MON)).json().weekStart).toBe(MON);
    const empty = (await a().get("/reports/weekly?weekStart=2026-10-05")).json();
    expect(empty.summaryText).toBe("Veckorapport v. 41 (5 okt–11 okt)");
    const cur = (await a().get("/reports/weekly")).json();
    expect(mondayOf(cur.weekStart)).toBe(cur.weekStart);
    expect((await a().get("/reports/weekly?weekStart=nope")).statusCode).toBe(422);
    const ow = (await (await other()).get("/reports/weekly?weekStart=" + MON)).json();
    expect(ow.absences.total).toBe(0);
    expect(ow.summaryText).toBe("Veckorapport v. 51 (14 dec–20 dec)");
  });
});

describe("Drop 3B in OpenAPI", () => {
  it("documents the new endpoints", async () => {
    const doc = (await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json();
    for (const p of ["/team-pulses", "/team-pulses/{date}", "/contact-trends", "/contact-trends/{id}/increment", "/contact-trends/reset-week", "/escalation-contacts", "/quick-captures", "/quick-captures/{id}/convert", "/reports/weekly"]) {
      expect(doc.paths[p], p).toBeTruthy();
    }
    expect(doc.components.schemas.Today.properties.inboxCount).toBeTruthy();
  });
});
