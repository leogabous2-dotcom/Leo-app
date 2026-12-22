import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { api, createTestApp, login, OTHER, resetDb } from "./helpers.js";
import { computeBreakDips } from "../src/lib/breaks.js";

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
const areas = async () => (await a().get("/work-areas")).json().items as { id: string; name: string; minStaff: number }[];
const areaByName = async (n: string) => (await areas()).find((w) => w.name === n)!;
// Winter date (CET, UTC+1): 2099-01-14 is a Wednesday.
const D = "2099-01-14";
const at = (hm: string, d = D) => new Date(d + "T" + hm + ":00+01:00").toISOString();
const shift = async (employeeId: string, from: string, to: string, workAreaId: string | null) => {
  const r = await a().post("/shifts", { employeeId, startsAt: at(from), endsAt: at(to), workAreaId });
  if (r.statusCode !== 201) throw new Error("shift " + r.body);
  return r.json();
};

describe("Drop 3A: breaks (Raster)", () => {
  it("creates, lists, updates, deletes; infers the area from the shift; validates", async () => {
    const anna = await emp("Anna");
    const tel = await areaByName("Telefon");
    const chatt = await areaByName("Chatt");
    await shift(anna.id, "08:00", "17:00", tel.id);

    const c = await a().post("/breaks", { employeeId: anna.id, date: D, kind: "lunch", startsAt: "12:00", endsAt: "12:30" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ employeeId: anna.id, employeeName: "Anna", date: D, kind: "lunch", startsAt: "12:00", endsAt: "12:30", workAreaId: tel.id });
    const b = await a().post("/breaks", { employeeId: anna.id, date: D, startsAt: "10:00", endsAt: "10:15", workAreaId: chatt.id });
    expect(b.json()).toMatchObject({ kind: "break", workAreaId: chatt.id });
    const none = await a().post("/breaks", { employeeId: anna.id, date: D, startsAt: "14:00", endsAt: "14:15", workAreaId: null });
    expect(none.json().workAreaId).toBeNull();

    const list = async (q = "") => (await a().get("/breaks" + q)).json().items.map((x: any) => x.startsAt);
    expect(await list("?date=" + D)).toEqual(["10:00", "12:00", "14:00"]);
    expect(await list("?date=" + D + "&workAreaId=" + chatt.id)).toEqual(["10:00"]);
    expect(await list("?employeeId=" + anna.id + "&from=2099-01-01&to=2099-01-31")).toHaveLength(3);
    expect(await list("?date=2099-01-15")).toEqual([]);

    expect((await a().post("/breaks", { employeeId: anna.id, date: D, startsAt: "12:30", endsAt: "12:00" })).statusCode).toBe(422);
    expect((await a().post("/breaks", { employeeId: anna.id, date: D, startsAt: "12:00", endsAt: "12:00" })).statusCode).toBe(422);
    expect((await a().post("/breaks", { employeeId: anna.id, date: D, startsAt: "9:00", endsAt: "10:00" })).statusCode).toBe(422);
    expect((await a().post("/breaks", { employeeId: anna.id, date: D, startsAt: "09:00", endsAt: "10:00", kind: "fika" })).statusCode).toBe(422);

    const p = await a().patch("/breaks/" + c.json().id, { endsAt: "12:45", kind: "break" });
    expect(p.json()).toMatchObject({ endsAt: "12:45", kind: "break" });
    expect((await a().patch("/breaks/" + c.json().id, { endsAt: "11:00" })).statusCode).toBe(422);
    expect((await a().get("/breaks/" + c.json().id)).json().endsAt).toBe("12:45");

    const o = await other();
    expect((await o.get("/breaks")).json().items).toEqual([]);
    expect((await o.get("/breaks/" + c.json().id)).statusCode).toBe(404);
    expect((await o.patch("/breaks/" + c.json().id, { kind: "lunch" })).statusCode).toBe(404);
    expect((await o.del("/breaks/" + c.json().id)).statusCode).toBe(404);
    expect((await o.post("/breaks", { employeeId: anna.id, date: D, startsAt: "09:00", endsAt: "09:15" })).statusCode).toBe(422);

    expect((await a().del("/breaks/" + c.json().id)).statusCode).toBe(204);
    expect((await a().del("/breaks/" + c.json().id)).statusCode).toBe(404);
  });

  it("computes break dips", () => {
    const t0 = (hm: string) => new Date("2099-01-14T" + hm + ":00+01:00");
    const lm = (d: Date) => { const m = (d.getTime() - t0("00:00").getTime()) / 60000; return Math.max(0, Math.min(1440, m)); };
    const areas = [{ id: "tel", name: "Telefon", minStaff: 2 }];
    const shifts = [
      { employeeId: "a", workAreaId: "tel", startsAt: t0("08:00"), endsAt: t0("17:00") },
      { employeeId: "b", workAreaId: "tel", startsAt: t0("08:00"), endsAt: t0("17:00") },
    ];
    const dips = computeBreakDips(areas, shifts, [
      { employeeId: "a", workAreaId: "tel", startsAt: "12:00", endsAt: "12:30" },
      { employeeId: "b", workAreaId: "tel", startsAt: "12:15", endsAt: "12:45" },
    ], new Set(), lm);
    // split: 12:00-12:15 -> 1, 12:15-12:30 -> 0, 12:30-12:45 -> 1
    expect(dips.map((d) => [d.startsAt, d.endsAt, d.availableCount])).toEqual([["12:00", "12:15", 1], ["12:15", "12:30", 0], ["12:30", "12:45", 1]]);
    // three staff, one on break: still at minStaff -> no dip
    const three = [...shifts, { employeeId: "c", workAreaId: "tel", startsAt: t0("08:00"), endsAt: t0("17:00") }];
    expect(computeBreakDips(areas, three, [{ employeeId: "a", workAreaId: "tel", startsAt: "12:00", endsAt: "12:30" }], new Set(), lm)).toEqual([]);
    // absent employee is not counted
    expect(computeBreakDips(areas, three, [{ employeeId: "a", workAreaId: "tel", startsAt: "12:00", endsAt: "12:30" }], new Set(["c"]), lm)).toHaveLength(1);
  });

  it("surfaces breaks and breakDips on /today", async () => {
    const tel = await areaByName("Telefon");
    await a().patch("/work-areas/" + tel.id, { minStaff: 2 });
    const anna = await emp("Anna"), bo = await emp("Bo");
    await shift(anna.id, "08:00", "17:00", tel.id);
    await shift(bo.id, "08:00", "17:00", tel.id);
    await a().post("/breaks", { employeeId: anna.id, date: D, kind: "lunch", startsAt: "12:00", endsAt: "12:30" });
    const t = (await a().get("/today?date=" + D)).json();
    expect(t.breaks.map((b: any) => [b.employeeName, b.kind, b.startsAt])).toEqual([["Anna", "lunch", "12:00"]]);
    expect(t.breakDips).toEqual([{ workAreaId: tel.id, workAreaName: "Telefon", startsAt: "12:00", endsAt: "12:30", availableCount: 1, minStaff: 2 }]);
    const quiet = (await a().get("/today?date=2099-01-15")).json();
    expect(quiet.breaks).toEqual([]);
    expect(quiet.breakDips).toEqual([]);
  });
});

describe("Drop 3A: incidents (Driftstörningar)", () => {
  it("CRUD, resolve/reopen, filters, team update text, owner scoping", async () => {
    const tel = await areaByName("Telefon");
    const chatt = await areaByName("Chatt");
    const c = await a().post("/incidents", { title: "Inloggning till ärendesystemet nere", startedAt: at("09:15"), workAreaIds: [tel.id, chatt.id], workaround: "Ta emot ärenden via mejl", ticketId: "INC-204" });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ title: "Inloggning till ärendesystemet nere", resolvedAt: null, active: true, durationMinutes: null, ticketId: "INC-204", workaround: "Ta emot ärenden via mejl" });
    expect(c.json().workAreaIds.sort()).toEqual([tel.id, chatt.id].sort());
    expect(c.json().teamUpdateText).toBe("Driftstörning: Inloggning till ärendesystemet nere. Start 09:15. Påverkar: Telefon, Chatt. Tillfällig lösning: Ta emot ärenden via mejl. Ärende #INC-204");
    const d = await a().post("/incidents", { title: "Kötopp" });
    expect(d.json()).toMatchObject({ workAreaIds: [], workaround: "", ticketId: null, teamUpdateText: "Driftstörning: Kötopp. Start " + d.json().teamUpdateText.slice(-6) });

    const titles = async (q = "") => (await a().get("/incidents" + q)).json().items.map((i: any) => i.title);
    expect((await titles()).sort()).toEqual(["Inloggning till ärendesystemet nere", "Kötopp"]);
    expect(await titles("?workAreaId=" + tel.id)).toEqual(["Inloggning till ärendesystemet nere"]);
    expect(await titles("?from=2099-01-15")).toEqual([]);

    const r = await a().post("/incidents/" + c.json().id + "/resolve", { resolvedAt: at("11:40") });
    expect(r.json()).toMatchObject({ active: false, durationMinutes: 145 });
    expect(await titles("?status=active")).toEqual(["Kötopp"]);
    expect(await titles("?status=resolved")).toEqual(["Inloggning till ärendesystemet nere"]);
    expect((await a().post("/incidents/" + c.json().id + "/reopen")).json()).toMatchObject({ active: true, resolvedAt: null });
    const again = await a().post("/incidents/" + c.json().id + "/resolve", { resolvedAt: at("12:00") });
    expect(again.json().active).toBe(false);
    // resolving with the default "now" (2026) before the 2099 start is rejected
    await a().post("/incidents/" + c.json().id + "/reopen");
    expect((await a().post("/incidents/" + c.json().id + "/resolve")).statusCode).toBe(422);
    await a().post("/incidents/" + c.json().id + "/resolve", { resolvedAt: at("11:40") });
    expect((await a().post("/incidents/" + c.json().id + "/resolve", { resolvedAt: at("08:00") })).statusCode).toBe(422);

    const p = await a().patch("/incidents/" + c.json().id, { workAreaIds: [chatt.id], ticketId: null, resolvedAt: null });
    expect(p.json()).toMatchObject({ workAreaIds: [chatt.id], ticketId: null, active: true });
    expect((await a().post("/incidents", { title: "" })).statusCode).toBe(422);
    expect((await a().get("/incidents?status=bogus")).statusCode).toBe(422);

    const o = await other();
    expect((await o.get("/incidents")).json().items).toEqual([]);
    expect((await o.get("/incidents/" + c.json().id)).statusCode).toBe(404);
    expect((await o.post("/incidents/" + c.json().id + "/resolve", {})).statusCode).toBe(404);
    expect((await o.del("/incidents/" + c.json().id)).statusCode).toBe(404);
    expect((await a().post("/incidents", { title: "x", workAreaIds: [(await o.get("/work-areas")).json().items[0].id] })).statusCode).toBe(422);

    expect((await a().del("/incidents/" + c.json().id)).statusCode).toBe(204);
    expect((await a().get("/incidents/" + c.json().id)).statusCode).toBe(404);
  });

  it("shows active incidents on /today and adds incidents to the handover", async () => {
    const tel = await areaByName("Telefon");
    const act = await a().post("/incidents", { title: "Inloggning nere", startedAt: at("09:15"), workAreaIds: [tel.id], workaround: "Mejl", ticketId: "INC-1" });
    const res = await a().post("/incidents", { title: "Telefoni strulade", startedAt: at("07:00") });
    await a().post("/incidents/" + res.json().id + "/resolve", { resolvedAt: at("08:10") });
    const old = await a().post("/incidents", { title: "Gammal", startedAt: at("10:00", "2099-01-10") });
    await a().post("/incidents/" + old.json().id + "/resolve", { resolvedAt: at("11:00", "2099-01-10") });

    const t = (await a().get("/today?date=" + D)).json();
    expect(t.activeIncidents.map((i: any) => i.id)).toEqual([act.json().id]);
    expect(t.handoverSummary.incidents.map((i: any) => i.title).sort()).toEqual(["Inloggning nere", "Telefoni strulade"]);
    const text: string = t.handoverSummary.text;
    expect(text).toContain("Driftstörningar:");
    expect(text).toContain("- Inloggning nere (Start 09:15, Telefon, tillfällig lösning: Mejl, Ärende #INC-1)");
    expect(text).toContain("- Telefoni strulade (Start 07:00) Avslutad 08:10");
    expect(text).not.toContain("Gammal");

    const quiet = (await a().get("/today?date=2099-01-20")).json();
    // An unresolved incident stays active (banner) on later dates too
    expect(quiet.activeIncidents.map((i: any) => i.title)).toEqual(["Inloggning nere"]);
    expect(quiet.handoverSummary.text).toContain("Driftstörningar:");
    expect(quiet.handoverSummary.text).not.toContain("Telefoni strulade"); // resolved on another day
  });

  it("is searchable", async () => {
    await a().post("/incidents", { title: "Inloggning nere", ticketId: "INC-777", workaround: "Använd reservsystem" });
    expect((await a().get("/search?q=inloggning")).json().incidents).toHaveLength(1);
    expect((await a().get("/search?q=inc-777")).json().incidents).toHaveLength(1);
    expect((await a().get("/search?q=reservsystem")).json().incidents[0].title).toBe("Inloggning nere");
    expect((await a().get("/search?q=inloggning")).json().totalCount).toBe(1);
    expect((await (await other()).get("/search?q=inloggning")).json().incidents).toEqual([]);
    expect((await a().get("/search?q=")).json().incidents).toEqual([]);
  });
});

describe("Drop 3A: VIP follow-ups", () => {
  it("stores vip, filters, carries over to the next occurrence, and pins on /today + handover", async () => {
    const v = await a().post("/reminders", { title: "VIP kund väntar", caseId: "V-1", remindAt: at("15:00", "2099-02-01"), vip: true });
    expect(v.statusCode).toBe(201);
    expect(v.json().vip).toBe(true);
    const n = await a().post("/reminders", { title: "Vanlig", remindAt: at("10:00") });
    expect(n.json().vip).toBe(false);
    expect((await a().get("/reminders?vip=true")).json().items.map((r: any) => r.title)).toEqual(["VIP kund väntar"]);

    // VIP due later is still listed on today
    const t = (await a().get("/today?date=" + D)).json();
    expect(t.vipReminders.map((r: any) => r.title)).toEqual(["VIP kund väntar"]);
    expect(t.handoverSummary.vipCases).toEqual([{ id: v.json().id, title: "VIP kund väntar", caseId: "V-1", remindAt: v.json().remindAt }]);
    expect(t.handoverSummary.text).toContain("VIP-ärenden:\n- V-1: VIP kund väntar (15:00)");

    // done VIP drops out of the pinned list, flag stays
    const done = await a().patch("/reminders/" + v.json().id, { done: true });
    expect(done.json()).toMatchObject({ done: true, vip: true });
    expect((await a().get("/today?date=" + D)).json().vipReminders).toEqual([]);

    const rep = await a().post("/reminders", { title: "VIP veckovis", remindAt: at("10:00"), repeat: "weekly", vip: true });
    const next = await a().patch("/reminders/" + rep.json().id, { done: true });
    expect(next.json().nextReminder.vip).toBe(true);
    expect((await a().patch("/reminders/" + n.json().id, { vip: true })).json().vip).toBe(true);
    expect((await (await other()).get("/today?date=" + D)).json().vipReminders).toEqual([]);
  });
});

describe("Drop 3A: skills matrix & coverage", () => {
  it("stores skill levels and languages on employees", async () => {
    const tel = await areaByName("Telefon");
    const chatt = await areaByName("Chatt");
    const anna = await emp("Anna", { workAreaIds: [tel.id] });
    expect(anna.skillLevels).toEqual([{ workAreaId: tel.id, level: "certified" }]);
    expect(anna.languageLevels).toEqual([]);

    const p = await a().patch("/employees/" + anna.id, {
      skillLevels: [{ workAreaId: tel.id, level: "training" }, { workAreaId: chatt.id, level: "certified" }],
      languageLevels: [{ language: "SV", level: "certified" }, { language: "EN", level: "training" }],
    });
    expect(p.statusCode).toBe(200);
    expect(p.json().skillLevels).toHaveLength(2);
    expect(p.json().workAreaIds.sort()).toEqual([tel.id, chatt.id].sort());
    expect(p.json().languageLevels).toEqual([{ language: "EN", level: "training" }, { language: "SV", level: "certified" }]);

    // workAreaIds keeps existing levels
    const w = await a().patch("/employees/" + anna.id, { workAreaIds: [tel.id] });
    expect(w.json().skillLevels).toEqual([{ workAreaId: tel.id, level: "training" }]);

    const put = await a().put("/employees/" + anna.id + "/skills", { languageLevels: [] });
    expect(put.json().languageLevels).toEqual([]);
    expect(put.json().skillLevels).toEqual([{ workAreaId: tel.id, level: "training" }]);
    expect((await a().put("/employees/" + anna.id + "/skills", { skillLevels: [{ workAreaId: tel.id, level: "expert" }] })).statusCode).toBe(422);
    const o = await other();
    expect((await o.put("/employees/" + anna.id + "/skills", { languageLevels: [] })).statusCode).toBe(404);
    const ow = (await o.get("/work-areas")).json().items[0];
    expect((await a().patch("/employees/" + anna.id, { skillLevels: [{ workAreaId: ow.id, level: "certified" }] })).statusCode).toBe(422);
    expect((await a().get("/employees/" + anna.id)).json().skillLevels).toEqual([{ workAreaId: tel.id, level: "training" }]);
  });

  it("returns the matrix with filters", async () => {
    const tel = await areaByName("Telefon");
    const chatt = await areaByName("Chatt");
    const anna = await emp("Anna", { skillLevels: [{ workAreaId: tel.id, level: "certified" }], languageLevels: [{ language: "SV", level: "certified" }] });
    const bo = await emp("Bo", { skillLevels: [{ workAreaId: chatt.id, level: "training" }], languageLevels: [{ language: "EN", level: "training" }] });
    await emp("Cilla").then((e: any) => a().post("/employees/" + e.id + "/archive"));

    const m = (await a().get("/skills/matrix")).json();
    expect(m.employees.map((e: any) => e.name)).toEqual(["Anna", "Bo"]);
    expect(m.languages).toEqual(["EN", "SV"]);
    const row = (n: string) => m.employees.find((e: any) => e.name === n);
    expect(row("Anna").skills.find((s: any) => s.workAreaId === tel.id).level).toBe("certified");
    expect(row("Anna").skills.find((s: any) => s.workAreaId === chatt.id).level).toBeNull();
    expect(row("Bo").skills.find((s: any) => s.workAreaId === chatt.id).level).toBe("training");
    expect(m.workAreas.length).toBe((await areas()).length);

    const cert = (await a().get("/skills/matrix?certifiedOnly=true")).json();
    expect(cert.employees.map((e: any) => e.name)).toEqual(["Anna"]);
    const one = (await a().get("/skills/matrix?workAreaId=" + chatt.id)).json();
    expect(one.workAreas.map((w: any) => w.id)).toEqual([chatt.id]);
    expect(one.employees.every((e: any) => e.skills.length === 1)).toBe(true);
    expect((await a().get("/skills/matrix?includeInactive=true")).json().employees).toHaveLength(3);
    expect((await a().get("/skills/matrix?certifiedOnly=true&workAreaId=" + chatt.id)).json().employees).toEqual([]);
    expect((await (await other()).get("/skills/matrix")).json().employees).toEqual([]);
    void anna; void bo;
  });

  it("suggests coverage", async () => {
    const tel = await areaByName("Telefon");
    const chatt = await areaByName("Chatt");
    await a().patch("/work-areas/" + tel.id, { minStaff: 2 });
    const a1 = await emp("Anders", { skillLevels: [{ workAreaId: tel.id, level: "certified" }] }); // on Telefon
    const b1 = await emp("Berit", { skillLevels: [{ workAreaId: tel.id, level: "certified" }] }); // on Chatt
    const c1 = await emp("Cesar", { skillLevels: [{ workAreaId: tel.id, level: "training" }] }); // on Chatt
    const d1 = await emp("Disa", { skillLevels: [{ workAreaId: tel.id, level: "certified" }] }); // not scheduled
    const e1 = await emp("Erik", { skillLevels: [{ workAreaId: tel.id, level: "training" }] }); // not scheduled, training
    const f1 = await emp("Frida", { skillLevels: [{ workAreaId: tel.id, level: "certified" }] }); // on Chatt but sick
    const g1 = await emp("Gustav", { skillLevels: [{ workAreaId: chatt.id, level: "certified" }] }); // not trained on Telefon
    await shift(a1.id, "08:00", "17:00", tel.id);
    await shift(b1.id, "08:00", "17:00", chatt.id);
    await shift(c1.id, "08:00", "17:00", chatt.id);
    await shift(f1.id, "08:00", "17:00", chatt.id);
    await shift(g1.id, "08:00", "17:00", chatt.id);
    await a().post("/absences", { employeeId: f1.id, kind: "sick", startsOn: D, endsOn: D });
    await a().post("/absences", { employeeId: a1.id, kind: "sick", startsOn: D, endsOn: D });

    const r = await a().get("/coverage/suggestions?workAreaId=" + tel.id + "&date=" + D);
    expect(r.statusCode).toBe(200);
    const s = r.json();
    expect(s).toMatchObject({ date: D, workArea: { id: tel.id, name: "Telefon", minStaff: 2 }, assignedCount: 0, understaffed: true });
    expect(s.availableToday.map((c: any) => [c.employeeName, c.level, c.currentWorkAreaName])).toEqual([
      ["Berit", "certified", "Chatt"], ["Cesar", "training", "Chatt"],
    ]);
    expect(s.notScheduledToday.map((c: any) => c.employeeName)).toEqual(["Disa"]);
    expect(s.absences.map((x: any) => x.employeeName + ":" + x.kind).sort()).toEqual(["Anders:sick", "Frida:sick"]);
    void d1; void e1;

    expect((await a().get("/coverage/suggestions")).statusCode).toBe(422);
    expect((await a().get("/coverage/suggestions?workAreaId=00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
    expect((await (await other()).get("/coverage/suggestions?workAreaId=" + tel.id)).statusCode).toBe(404);
  });
});

describe("Drop 3A in OpenAPI", () => {
  it("documents the new endpoints and fields", async () => {
    const doc = (await app.inject({ method: "GET", url: "/api/v1/openapi.json" })).json();
    for (const p of ["/breaks", "/breaks/{id}", "/incidents", "/incidents/{id}/resolve", "/incidents/{id}/reopen", "/skills/matrix", "/employees/{id}/skills", "/coverage/suggestions"]) {
      expect(doc.paths[p], p).toBeTruthy();
    }
    expect(doc.components.schemas.Reminder.properties.vip).toBeTruthy();
    expect(doc.components.schemas.Employee.properties.skillLevels).toBeTruthy();
    expect(doc.components.schemas.Today.properties.breakDips).toBeTruthy();
  });
});
