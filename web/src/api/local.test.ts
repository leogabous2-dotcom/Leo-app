import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ApiError } from "./errors";
import { createLocalApi, type KeyValueStorage } from "./local";
import { calendarDaysBetween, nextRemindAt, snoozeRemindAt } from "../lib/service";
import { addDays, formatHm, localDate, stockholmDateTime, stockholmToday } from "../lib/time";

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function setup() {
  return createLocalApi(memoryStorage());
}

function walk(dir: string): string {
  let out = "";
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.endsWith(".test.ts")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out += walk(full);
    else if (/\.(ts|tsx|css|html|webmanifest)$/.test(name)) out += `\n${readFileSync(full, "utf8")}`;
  }
  return out;
}

describe("on-device storage", () => {
  it("keeps the API client for the server build and has no budgeting UI", () => {
    const client = readFileSync(new URL("./client.ts", import.meta.url), "utf8");
    expect(client).toContain('import.meta.env.VITE_STORAGE_MODE === "local"');
    const remote = readFileSync(new URL("./remote.ts", import.meta.url), "utf8");
    expect(remote).toContain('"/api/v1/auth/me"');
    expect(remote).toContain('"/api/v1/employees"');
    expect(remote).toContain('"/api/v1/tasks"');
    expect(remote).toContain('"/api/v1/shifts"');
    expect(remote).toContain('"/api/v1/notes"');
    expect(remote).not.toMatch(/\/api\/v1\/(summary|budgets|transactions|categories)/);
    const src = walk(new URL("..", import.meta.url).pathname);
    expect(src).not.toMatch(/Ekonomi/);
    expect(src).not.toMatch(/amountMinor/);
    const workflow = readFileSync(new URL("../../../.github/workflows/deploy-pages.yml", import.meta.url), "utf8");
    expect(workflow).toContain("VITE_STORAGE_MODE: local");
    expect(workflow).toContain("VITE_BASE_PATH: /Leo-app/");
    expect(workflow).toContain("actions/deploy-pages@v4");
  });

  it("seeds work areas and an overnight shift template once", async () => {
    const { api } = setup();
    const areas = await api.workAreas();
    expect(areas.map((area) => area.name)).toEqual(["Telefon", "Chatt", "Mejl", "Eskaleringar", "Backoffice"]);
    expect(areas.every((area) => area.minStaff === 1 && !area.archived)).toBe(true);
    const templates = await api.templates();
    const night = templates.find((tpl) => tpl.startTime.startsWith("22:00") && tpl.endTime.startsWith("06:00"));
    expect(night?.overnight).toBe(true);
    expect(night?.name).toBe("Natt");
    const user = await api.me();
    expect(user.user.name).toBe("Leo");
    expect(user.user.timezone).toBe("Europe/Stockholm");
    expect((await api.workAreas()).map((area) => area.id)).toEqual(areas.map((area) => area.id));
  });

  it("creates, edits, completes and deletes tasks with all-day and clock times", async () => {
    const { api } = setup();
    const allDay = await api.createTask({ title: "Handla", allDay: true, dueAt: "2026-12-16", priority: "high" });
    expect(allDay.allDay).toBe(true);
    expect(allDay.dueAt).toBe(stockholmDateTime("2026-12-16", "00:00").toISOString());
    const timed = await api.createTask({
      title: "Möte",
      allDay: false,
      dueAt: stockholmDateTime("2026-12-16", "18:00").toISOString(),
    });
    const edited = await api.patchTask(timed.id, { title: "Möte med teamet", priority: "low" });
    expect(edited.title).toBe("Möte med teamet");
    const done = await api.patchTask(allDay.id, { status: "done" });
    expect(done.status).toBe("done");
    const again = await api.patchTask(allDay.id, { status: "done" });
    expect(again.completedAt).toBe(done.completedAt);
    await api.deleteTask(timed.id);
    await expect(api.deleteTask(timed.id)).rejects.toMatchObject({ status: 404 });
  });

  it("archives agents and rejects overlapping shifts but allows back-to-back", async () => {
    const { api } = setup();
    const anna = await api.createEmployee({ name: "Anna", roleTitle: "Kundrådgivare" });
    expect(anna.active).toBe(true);
    expect(anna.oneOnOneOverdue).toBe(true);
    expect(anna.daysSinceLastOneOnOne).toBeNull();
    expect(anna.oneOnOneIntervalDays).toBe(14);
    const archived = await api.archiveEmployee(anna.id);
    expect(archived.active).toBe(false);
    expect(await api.employees({ active: "true" })).toEqual([]);
    await api.restoreEmployee(anna.id);
    const morning = stockholmDateTime("2027-06-16", "07:00").toISOString();
    const afternoon = stockholmDateTime("2027-06-16", "15:00").toISOString();
    const evening = stockholmDateTime("2027-06-16", "23:00").toISOString();
    await api.createShift({ employeeId: anna.id, startsAt: morning, endsAt: afternoon });
    await api.createShift({ employeeId: anna.id, startsAt: afternoon, endsAt: evening });
    await expect(api.createShift({
      employeeId: anna.id,
      startsAt: stockholmDateTime("2027-06-16", "14:00").toISOString(),
      endsAt: stockholmDateTime("2027-06-16", "16:00").toISOString(),
    })).rejects.toMatchObject({ code: "shift_overlap", status: 409 });
  });

  it("counts distinct staff and drops every absence except late", async () => {
    const { api } = setup();
    const areas = await api.workAreas();
    const phone = areas.find((area) => area.name === "Telefon");
    if (!phone) throw new Error("seed");
    await api.patchWorkArea(phone.id, { minStaff: 2 });
    const anna = await api.createEmployee({ name: "Anna", workAreaIds: [phone.id] });
    const bo = await api.createEmployee({ name: "Bo", workAreaIds: [phone.id] });
    const day = "2026-12-16";
    await api.createShift({
      employeeId: anna.id,
      workAreaId: phone.id,
      startsAt: stockholmDateTime(day, "08:00").toISOString(),
      endsAt: stockholmDateTime(day, "16:00").toISOString(),
    });
    await api.createShift({
      employeeId: bo.id,
      workAreaId: phone.id,
      startsAt: stockholmDateTime(day, "09:00").toISOString(),
      endsAt: stockholmDateTime(day, "17:00").toISOString(),
    });
    await api.createShift({
      employeeId: anna.id,
      workAreaId: phone.id,
      startsAt: stockholmDateTime(day, "18:00").toISOString(),
      endsAt: stockholmDateTime(addDays(day, 1), "20:00").toISOString(),
    });
    let board = await api.today(day);
    let telefon = board.areas.find((row) => row.area.id === phone.id);
    expect(telefon?.assignedCount).toBe(2);
    expect(telefon?.understaffed).toBe(false);

    await api.createAbsence({ employeeId: anna.id, kind: "sick", startsOn: day, endsOn: day });
    board = await api.today(day);
    telefon = board.areas.find((row) => row.area.id === phone.id);
    expect(telefon?.assignedCount).toBe(1);
    expect(telefon?.understaffed).toBe(true);
    expect(telefon?.people.find((person) => person.employee.id === anna.id)?.absent).toBe(true);

    await api.deleteAbsence((await api.absences())[0]!.id);
    await api.createAbsence({ employeeId: anna.id, kind: "late", startsOn: day, endsOn: day, note: "Trafik" });
    board = await api.today(day);
    telefon = board.areas.find((row) => row.area.id === phone.id);
    expect(telefon?.assignedCount).toBe(2);
    expect(telefon?.understaffed).toBe(false);
    expect(telefon?.people.find((person) => person.employee.id === anna.id)).toMatchObject({ absent: false, late: true });

    for (const kind of ["vab", "vacation", "leave", "other"] as const) {
      await api.deleteAbsence((await api.absences())[0]!.id);
      await api.createAbsence({ employeeId: bo.id, kind, startsOn: day, endsOn: day });
      const row = (await api.today(day)).areas.find((area) => area.area.id === phone.id);
      expect(row?.assignedCount).toBe(1);
      expect(row?.people.find((person) => person.employee.id === bo.id)?.absent).toBe(true);
    }
  });

  it("flags 1:1 from Stockholm days and bumps the date forward", async () => {
    const { api, exportBackup, importBackup } = setup();
    const anna = await api.createEmployee({ name: "Anna" });
    expect(anna.oneOnOneOverdue).toBe(true);
    expect(anna.lastOneOnOneOn).toBeNull();

    const today = stockholmToday();
    const thirteen = addDays(today, -13);
    expect(calendarDaysBetween(thirteen, today)).toBe(13);
    const note = await api.createNote({ body: "1:1 igår", employeeId: anna.id, tag: "one_on_one" });
    let fresh = (await api.employees()).find((row) => row.id === anna.id);
    expect(fresh?.lastOneOnOneOn).toBe(today);
    expect(fresh?.daysSinceLastOneOnOne).toBe(0);
    expect(fresh?.oneOnOneOverdue).toBe(false);

    await api.patchNote(note.id, { body: "redigerad text" });
    fresh = (await api.employees()).find((row) => row.id === anna.id);
    expect(fresh?.lastOneOnOneOn).toBe(today);

    const follow = await api.createFollowUp({
      title: "1:1 Anna",
      employeeId: anna.id,
      tag: "one_on_one",
      allDay: true,
      remindAt: addDays(today, -20),
      repeat: "none",
    });
    await api.completeFollowUp(follow.id);
    fresh = (await api.employees()).find((row) => row.id === anna.id);
    expect(fresh?.lastOneOnOneOn).toBe(today);
    expect(fresh?.oneOnOneOverdue).toBe(false);

    const old = await api.createEmployee({ name: "Bo" });
    expect((await api.employee(old.id)).oneOnOneOverdue).toBe(true);
    const exported = JSON.parse(await exportBackup()) as { employees: { id: string; lastOneOnOneOn: string | null }[] };
    const row = exported.employees.find((employee) => employee.id === old.id);
    if (!row) throw new Error("missing");
    row.lastOneOnOneOn = addDays(today, -14);
    await importBackup(JSON.stringify(exported));
    const due = await api.employee(old.id);
    expect(due.daysSinceLastOneOnOne).toBe(14);
    expect(due.oneOnOneOverdue).toBe(true);
    row.lastOneOnOneOn = addDays(today, -13);
    await importBackup(JSON.stringify(exported));
    const recent = await api.employee(old.id);
    expect(recent.daysSinceLastOneOnOne).toBe(13);
    expect(recent.oneOnOneOverdue).toBe(false);
    expect(calendarDaysBetween(addDays(today, -14), today)).toBe(14);
  });

  it("snoozes remindAt and spawns the next occurrence with the same wall-clock time", async () => {
    const fixed = new Date("2026-12-16T10:00:00.000Z");
    expect(snoozeRemindAt("hour", fixed).remindAt).toBe("2026-12-16T11:00:00.000Z");
    expect(snoozeRemindAt("tomorrow_9", fixed)).toEqual({
      remindAt: stockholmDateTime("2026-12-17", "09:00").toISOString(),
      allDay: false,
    });
    expect(snoozeRemindAt("next_week", fixed)).toEqual({
      remindAt: stockholmDateTime("2026-12-23", "09:00").toISOString(),
      allDay: false,
    });
    const monthly = nextRemindAt({
      remindAt: stockholmDateTime("2027-01-31", "15:00").toISOString(),
      allDay: false,
      repeat: "monthly",
    });
    expect(localDate(new Date(monthly!.remindAt))).toBe("2027-02-28");
    expect(formatHm(monthly!.remindAt)).toBe("15:00");

    const { api } = setup();
    const before = new Date();
    const row = await api.createFollowUp({
      title: "Ring kunden",
      allDay: false,
      remindAt: stockholmDateTime("2026-12-01", "14:30").toISOString(),
      repeat: "daily",
      tag: "escalation",
      caseId: " #12345 ",
    });
    expect(row.caseId).toBe("12345");
    expect(row.done).toBe(false);
    const snoozed = await api.snoozeFollowUp(row.id, "next_week");
    expect(snoozed.done).toBe(false);
    expect(snoozed.allDay).toBe(false);
    expect(formatHm(snoozed.remindAt)).toBe("09:00");
    expect(localDate(new Date(snoozed.remindAt))).toBe(addDays(stockholmToday(), 7));

    const doneFirst = await api.completeFollowUp(snoozed.id);
    expect(doneFirst.completed.done).toBe(true);
    expect(doneFirst.next?.repeat).toBe("daily");
    expect(doneFirst.next?.done).toBe(false);
    expect(formatHm(doneFirst.next!.remindAt)).toBe("09:00");
    expect(localDate(new Date(doneFirst.next!.remindAt))).toBe(addDays(localDate(new Date(snoozed.remindAt)), 1));
    expect(doneFirst.next?.caseId).toBe("12345");
    const again = await api.completeFollowUp(doneFirst.completed.id);
    expect(again.next).toBeNull();
    const reopened = await api.snoozeFollowUp(doneFirst.completed.id, "hour");
    expect(reopened.done).toBe(false);
    expect(reopened.completedAt).toBeNull();

    const hour = await api.snoozeFollowUp(doneFirst.next!.id, "hour");
    expect(hour.done).toBe(false);
    expect(new Date(hour.remindAt).getTime()).toBeGreaterThanOrEqual(before.getTime() + 3_600_000 - 5_000);
    const tomorrow = await api.snoozeFollowUp(hour.id, "tomorrow_9");
    expect(tomorrow.remindAt).toBe(stockholmDateTime(addDays(stockholmToday(), 1), "09:00").toISOString());
  });

  it("copies a handover with understaffed areas, absences and open escalations", async () => {
    const { api } = setup();
    const day = "2026-12-16";
    const areas = await api.workAreas();
    const phone = areas.find((area) => area.name === "Telefon")!;
    const chat = areas.find((area) => area.name === "Chatt")!;
    const anna = await api.createEmployee({ name: "Anna" });
    await api.createShift({
      employeeId: anna.id,
      workAreaId: phone.id,
      startsAt: stockholmDateTime(day, "08:00").toISOString(),
      endsAt: stockholmDateTime(day, "16:00").toISOString(),
    });
    await api.createAbsence({ employeeId: anna.id, kind: "vab", startsOn: day, endsOn: "2026-12-18", note: "Barn" });
    await api.createFollowUp({
      title: "Kund väntar",
      tag: "escalation",
      caseId: "12345",
      workAreaId: phone.id,
      employeeId: anna.id,
      allDay: true,
      remindAt: day,
    });
    await api.createFollowUp({
      title: "Senare eskalering",
      tag: "escalation",
      allDay: true,
      remindAt: "2026-12-20",
    });
    await api.createFollowUp({
      title: "Klar eskalering",
      tag: "escalation",
      allDay: true,
      remindAt: day,
    }).then((row) => api.completeFollowUp(row.id));
    const text = await api.handover(day);
    expect(text).toContain("Skiftöverlämning");
    expect(text).toContain("Telefon: 0 av 1");
    expect(text).toContain(`Chatt: 0 av ${chat.minStaff}`);
    expect(text).toContain("Anna · VAB");
    expect(text).toContain("Kund väntar · #12345");
    expect(text).not.toContain("Senare eskalering");
    expect(text).not.toContain("Klar eskalering");
    expect(text).not.toMatch(/Områdesanteckningar|Rutiner/);
  });

  it("resets checklist ticks per day and round-trips every record", async () => {
    const first = setup();
    const day = "2026-12-16";
    const agent = await first.api.createEmployee({ name: "Cia", skills: "sv en", goals: "NPS" });
    const area = (await first.api.workAreas())[0]!;
    await first.api.createShift({
      employeeId: agent.id,
      workAreaId: area.id,
      startsAt: stockholmDateTime(day, "22:00").toISOString(),
      endsAt: stockholmDateTime("2026-12-17", "06:00").toISOString(),
      note: "Kö",
    });
    await first.api.createAbsence({ employeeId: agent.id, kind: "leave", startsOn: day, endsOn: day });
    await first.api.createCoaching({ employeeId: agent.id, kind: "praise", body: "Bra samtal" });
    const follow = await first.api.createFollowUp({ title: "Återkoppla", remindAt: day, allDay: true });
    await first.api.createTask({ title: "Spara mig", allDay: true, dueAt: day });
    await first.api.createNote({ body: "Mötesanteckning", employeeId: agent.id, workAreaId: area.id, tag: "coaching" });
    const checked = await first.api.setChecklistItem(day, "morning-staff", true);
    expect(checked.templates.find((tpl) => tpl.id === "morning")?.items[0]?.done).toBe(true);
    const nextDay = await first.api.checklist("2026-12-17");
    expect(nextDay.templates.find((tpl) => tpl.id === "morning")?.items.every((item) => !item.done)).toBe(true);

    const json = await first.exportBackup();
    const parsed = JSON.parse(json) as { employees: unknown[]; workAreas: unknown[]; followUps: unknown[]; checklist: unknown };
    expect(parsed.employees).toHaveLength(1);
    expect(parsed.workAreas.length).toBeGreaterThan(0);
    expect(parsed.followUps).toHaveLength(1);
    expect(parsed.checklist).toBeTruthy();

    const second = setup();
    await second.api.createTask({ title: "Ska bort", allDay: true, dueAt: "2026-12-21" });
    await second.importBackup(json);
    expect((await second.api.tasks()).map((row) => row.title)).toEqual(["Spara mig"]);
    expect((await second.api.followUps()).map((row) => row.id)).toEqual([follow.id]);
    expect((await second.api.employees())[0]?.skills).toBe("sv en");
    await expect(second.importBackup("{")).rejects.toBeInstanceOf(ApiError);
    expect((await second.api.tasks()).map((row) => row.title)).toEqual(["Spara mig"]);
    await expect(second.importBackup(JSON.stringify({ hello: "world" }))).rejects.toMatchObject({ code: "invalid_backup" });
    expect((await second.api.tasks()).map((row) => row.title)).toEqual(["Spara mig"]);
  });
});
