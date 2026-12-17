import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ApiError } from "./errors";
import { createLocalApi, type KeyValueStorage } from "./local";
import { stockholmDateTime } from "../lib/time";

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function setup() {
  const bundle = createLocalApi(memoryStorage());
  return bundle;
}

describe("on-device storage", () => {
  it("keeps the /api/v1 client and switches only when VITE_STORAGE_MODE=local", () => {
    const src = readFileSync(new URL("./client.ts", import.meta.url), "utf8");
    expect(src).toContain('"/api/v1/auth/me"');
    expect(src).toContain('"/api/v1/today"');
    expect(src).toContain('"/api/v1/summary"');
    expect(src).toContain('import.meta.env.VITE_STORAGE_MODE === "local"');
    const workflow = readFileSync(new URL("../../../.github/workflows/deploy-pages.yml", import.meta.url), "utf8");
    expect(workflow).toContain("contents: read");
    expect(workflow).toContain("pages: write");
    expect(workflow).toContain("id-token: write");
    expect(workflow).toContain("actions: read");
    expect(workflow).toContain("VITE_STORAGE_MODE: local");
    expect(workflow).toContain("VITE_BASE_PATH: /Leo-app/");
    expect(workflow).toContain("actions/upload-pages-artifact@v3");
    expect(workflow).toContain("actions/deploy-pages@v4");
    expect(workflow).toMatch(/branches:\s*\[main\]/);
    expect(workflow).toContain("workflow_dispatch");
  });

  it("seeds Swedish categories and an overnight shift template once", async () => {
    const { api } = setup();
    const cats = await api.categories();
    expect(cats.filter((c) => c.kind === "expense").map((c) => c.name).sort()).toEqual(
      ["Boende", "Hälsa", "Mat", "Nöje", "Restaurang", "Transport", "Övrigt"].sort(),
    );
    expect(cats.filter((c) => c.kind === "income").map((c) => c.name)).toEqual(["Lön"]);
    expect(cats.at(-1)?.kind).toBe("income");
    const keys = cats.map((c) => `${c.kind}:${c.name.toLowerCase()}`);
    expect(keys).toEqual([...keys].sort());

    const templates = await api.templates();
    const night = templates.find((t) => t.startTime.startsWith("22:00") && t.endTime.startsWith("06:00"));
    expect(night?.overnight).toBe(true);
    expect(night?.name).toBe("Natt");
    expect(templates.map((t) => t.name)).toEqual(["Morgon", "Eftermiddag", "Natt"]);

    const user = await api.me();
    expect(user.user.name).toBe("Leo");
    expect(user.user.role).toBe("owner");
    expect(user.user.currency).toBe("SEK");
    expect(user.user.timezone).toBe("Europe/Stockholm");
    expect((await api.categories()).map((c) => c.id)).toEqual(cats.map((c) => c.id));
  });

  it("creates, edits, completes and deletes tasks with all-day and clock times", async () => {
    const { api } = setup();
    const allDay = await api.createTask({ title: "Handla", allDay: true, dueAt: "2026-12-16", priority: "high" });
    expect(allDay.allDay).toBe(true);
    expect(allDay.status).toBe("todo");
    expect(allDay.dueAt).toBe(stockholmDateTime("2026-12-16", "00:00").toISOString());

    const timed = await api.createTask({
      title: "Möte",
      allDay: false,
      dueAt: stockholmDateTime("2026-12-16", "18:00").toISOString(),
    });
    expect(timed.allDay).toBe(false);
    const edited = await api.patchTask(timed.id, { title: "Möte med teamet", priority: "low" });
    expect(edited.title).toBe("Möte med teamet");
    expect(edited.priority).toBe("low");

    const done = await api.patchTask(allDay.id, { status: "done" });
    expect(done.status).toBe("done");
    expect(done.completedAt).toBeTruthy();
    const again = await api.patchTask(allDay.id, { status: "done" });
    expect(again.completedAt).toBe(done.completedAt);
    const reopened = await api.patchTask(allDay.id, { status: "todo" });
    expect(reopened.completedAt).toBeNull();

    await api.deleteTask(timed.id);
    expect((await api.tasks()).map((t) => t.id)).toEqual([allDay.id]);
    await expect(api.deleteTask(timed.id)).rejects.toMatchObject({ status: 404 });
  });

  it("archives employees and rejects overlapping shifts but allows back-to-back", async () => {
    const { api } = setup();
    const anna = await api.createEmployee({ name: "Anna", roleTitle: "Kock", phone: "070", email: null, startedOn: "2026-01-15" });
    expect(anna.active).toBe(true);
    const archived = await api.archiveEmployee(anna.id);
    expect(archived.active).toBe(false);
    expect(await api.employees({ active: "true" })).toEqual([]);
    expect((await api.employees({ active: "false" })).map((e) => e.id)).toEqual([anna.id]);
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

    const detail = await api.employee(anna.id);
    expect(detail.name).toBe("Anna");
    expect(detail.upcomingShifts.length).toBeGreaterThan(0);
    expect(detail.openTasks).toEqual([]);
  });

  it("links a note to an employee or a task, not both", async () => {
    const { api } = setup();
    const person = await api.createEmployee({ name: "Bo" });
    const task = await api.createTask({ title: "Städa", allDay: true, dueAt: "2026-12-16", assigneeId: person.id });
    const note = await api.createNote({ body: "Ring imorgon", employeeId: person.id, title: "Samtal" });
    expect(note.employeeId).toBe(person.id);
    expect(note.taskId).toBeNull();
    const found = await api.notes({ q: "ring" });
    expect(found.map((n) => n.id)).toEqual([note.id]);
    await expect(api.patchNote(note.id, { taskId: task.id })).rejects.toMatchObject({ code: "note_link_conflict" });
    const moved = await api.patchNote(note.id, { employeeId: null, taskId: task.id });
    expect(moved.taskId).toBe(task.id);
    expect(moved.employeeId).toBeNull();
    await api.deleteTask(task.id);
    expect(await api.notes()).toEqual([]);
  });

  it("stores manual income and expense in öre and does not roll budgets over", async () => {
    const { api } = setup();
    const cats = await api.categories();
    const mat = cats.find((c) => c.name === "Mat");
    const lon = cats.find((c) => c.name === "Lön");
    if (!mat || !lon) throw new Error("seed missing");
    await api.createTransaction({ kind: "expense", amountMinor: 15000, occurredOn: "2026-12-16", categoryId: mat.id, description: "ICA" });
    await api.createTransaction({ kind: "expense", amountMinor: 2000, occurredOn: "2026-12-16", categoryId: null, description: null });
    await api.createTransaction({ kind: "income", amountMinor: 300000, occurredOn: "2026-12-01", categoryId: lon.id, description: "December" });
    await api.createTransaction({ kind: "expense", amountMinor: 99999, occurredOn: "2026-11-30", categoryId: mat.id, description: "November" });
    await expect(api.createTransaction({ kind: "income", amountMinor: 100, occurredOn: "2026-12-01", categoryId: mat.id })).rejects.toMatchObject({
      code: "category_kind_mismatch",
    });

    const months = ["2026-11", "2026-12", "2027-01"];
    await Promise.all(months.map((month, i) => api.putBudget({ month, categoryId: mat.id, limitMinor: (i + 1) * 1000 })));
    const november = await api.summary("2026-11");
    const december = await api.summary("2026-12");
    const january = await api.summary("2027-01");
    expect(november.expenses).toBe(99999);
    expect(november.byCategory.find((row) => row.categoryId === mat.id)).toMatchObject({ spent: 99999, limit: 1000, remaining: 1000 - 99999 });
    expect(december).toMatchObject({ month: "2026-12", income: 300000, expenses: 17000, net: 283000 });
    expect(december.daily).toHaveLength(31);
    expect(december.daily.find((d) => d.date === "2026-12-16")?.spent).toBe(17000);
    expect(december.daily.find((d) => d.date === "2026-12-01")?.spent).toBe(0);
    const matRow = december.byCategory.find((row) => row.categoryId === mat.id);
    expect(matRow).toEqual({ categoryId: mat.id, spent: 15000, limit: 2000, remaining: 2000 - 15000 });
    expect(december.byCategory.at(-1)).toEqual({ categoryId: null, spent: 2000, limit: null, remaining: null });
    expect(december.byCategory.filter((row) => row.categoryId === mat.id)).toHaveLength(1);
    expect(january.expenses).toBe(0);
    expect(january.byCategory.find((row) => row.categoryId === mat.id)?.limit).toBe(3000);
    expect(january.income).toBe(0);

    const updated = await api.putBudget({ month: "2026-12", categoryId: mat.id, limitMinor: 50000 });
    expect(updated.month).toBe("2026-12");
    expect(updated.limitMinor).toBe(50000);
    expect((await api.summary("2026-12")).byCategory.find((row) => row.categoryId === mat.id)?.limit).toBe(50000);
    expect((await api.summary("2026-11")).byCategory.find((row) => row.categoryId === mat.id)?.limit).toBe(1000);
  });

  it("matches the today response shape, including the month budget summary", async () => {
    const { api } = setup();
    const cats = await api.categories();
    const mat = cats.find((c) => c.name === "Mat");
    if (!mat) throw new Error("seed missing");
    const person = await api.createEmployee({ name: "Cia" });
    await api.createTask({ title: "Igår", allDay: true, dueAt: "2026-12-15" });
    const todayTask = await api.createTask({ title: "Idag", allDay: true, dueAt: "2026-12-16" });
    await api.createTask({ title: "Senare idag", allDay: false, dueAt: stockholmDateTime("2026-12-16", "18:00").toISOString() });
    await api.createTask({ title: "Klar", allDay: true, dueAt: "2026-12-16" }).then((task) => api.patchTask(task.id, { status: "done" }));
    await api.createShift({
      employeeId: person.id,
      startsAt: stockholmDateTime("2026-12-16", "22:00").toISOString(),
      endsAt: stockholmDateTime("2026-12-17", "06:00").toISOString(),
      location: "Kök",
    });
    await api.createTransaction({ kind: "expense", amountMinor: 15000, occurredOn: "2026-12-16", categoryId: mat.id });
    await api.createTransaction({ kind: "expense", amountMinor: 2000, occurredOn: "2026-12-16", categoryId: null });
    await api.createTransaction({ kind: "income", amountMinor: 300000, occurredOn: "2026-12-02", categoryId: null });
    await api.putBudget({ month: "2026-12", categoryId: mat.id, limitMinor: 50000 });

    const today = await api.today("2026-12-16");
    expect(today.date).toBe("2026-12-16");
    expect(today.tasksDue.map((t) => t.title)).toEqual(["Idag", "Senare idag"]);
    expect(today.overdueTasks.map((t) => t.title)).toEqual(["Igår"]);
    expect(today.events).toEqual([]);
    expect(today.shifts).toHaveLength(1);
    expect(today.shifts[0]?.location).toBe("Kök");
    expect(today.spentToday).toBe(17000);
    expect(today.monthBudgetSummary).toEqual({
      month: "2026-12",
      income: 300000,
      expenses: 17000,
      net: 283000,
      totalLimit: 50000,
      budgetedSpent: 15000,
      remaining: 35000,
    });
    expect(Object.keys(today).sort()).toEqual(["date", "events", "monthBudgetSummary", "overdueTasks", "shifts", "spentToday", "tasksDue"]);
    expect(Object.keys(today.monthBudgetSummary).sort()).toEqual(["budgetedSpent", "expenses", "income", "month", "net", "remaining", "totalLimit"]);

    await api.patchTask(todayTask.id, { status: "done" });
    expect((await api.today("2026-12-16")).tasksDue.map((t) => t.title)).toEqual(["Senare idag"]);
  });

  it("round-trips a JSON backup and rejects a file that would wipe the phone", async () => {
    const first = setup();
    const task = await first.api.createTask({ title: "Spara mig", allDay: true, dueAt: "2026-12-20" });
    const json = await first.exportBackup();
    const second = setup();
    await second.api.createTask({ title: "Ska bort", allDay: true, dueAt: "2026-12-21" });
    await second.importBackup(json);
    const restored = await second.api.tasks();
    expect(restored.map((t) => t.id)).toEqual([task.id]);
    expect((await second.api.templates()).some((t) => t.overnight)).toBe(true);
    await expect(second.importBackup("{")).rejects.toBeInstanceOf(ApiError);
    expect((await second.api.tasks()).map((t) => t.id)).toEqual([task.id]);
    await expect(second.importBackup(JSON.stringify({ hello: "world" }))).rejects.toMatchObject({ code: "invalid_backup" });
  });
});
