import { describe, expect, it } from "vitest";
import { createLocalApi, parseBackup, type KeyValueStorage } from "../api/local";
import { formatAht, formatKpiDelta, kpiSeries, kpiTrend, parseAht, sparklinePoints, teamKpiSnapshot } from "./kpi";
import { DEFAULT_ONBOARDING_TEMPLATE, onboardingProgress, seedOnboardingItems } from "./onboarding";
import { coachingFollowUpTitle, needsCoachingFollowUp } from "./coaching";

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

const r1Backup = {
  version: 2,
  user: { id: "u1", email: "leo@denna-enhet", name: "Leo", role: "owner", currency: "SEK", timezone: "Europe/Stockholm", createdAt: "2026-12-01T00:00:00.000Z" },
  employees: [{
    id: "e1", name: "Anna", roleTitle: null, phone: null, email: null, active: true, startedOn: null,
    skills: "", goals: "", workAreaIds: [], lastOneOnOneOn: null, oneOnOneIntervalDays: 14,
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  }],
  workAreas: [],
  shifts: [],
  absences: [],
  coaching: [],
  followUps: [],
  tasks: [],
  notes: [],
  templates: [],
  checklist: { enabled: { morning: true, handover: true }, ticks: {} },
};

describe("KPI trend, delta and AHT parsing", () => {
  it("parses m:ss and plain seconds and formats m:ss", () => {
    expect(parseAht("4:30")).toBe(270);
    expect(parseAht("4:12")).toBe(252);
    expect(parseAht("252")).toBe(252);
    expect(parseAht("")).toBeNull();
    expect(parseAht("4:99")).toBeNull();
    expect(formatAht(252)).toBe("4:12");
    expect(formatAht(270)).toBe("4:30");
    expect(formatAht(65)).toBe("1:05");
  });

  it("computes latest vs previous delta and treats lower AHT as better", () => {
    const csat = kpiTrend([{ value: 80 }, { value: 86 }]);
    expect(csat).toMatchObject({ latest: 86, previous: 80, delta: 6, direction: "up", improved: true });
    const aht = kpiTrend([{ value: 270 }, { value: 252 }], true);
    expect(aht).toMatchObject({ latest: 252, previous: 270, delta: -18, direction: "down", improved: true });
    const worseAht = kpiTrend([{ value: 240 }, { value: 260 }], true);
    expect(worseAht.improved).toBe(false);
    expect(formatKpiDelta("csat", 6)).toBe("+6");
    expect(formatKpiDelta("aht", -18)).toBe("−0:18");
    expect(sparklinePoints([1, 2, 3]).split(" ")).toHaveLength(3);
  });

  it("builds a six-point series and team snapshot from team rows or averages", () => {
    const entries = [
      { id: "1", date: "2026-12-10", employeeId: "e1", csat: 70, fcr: 60, ahtSeconds: 300, createdAt: "a", updatedAt: "a" },
      { id: "2", date: "2026-12-18", employeeId: null, csat: 90, fcr: 80, ahtSeconds: 240, createdAt: "b", updatedAt: "b" },
      { id: "3", date: "2026-12-20", employeeId: "e1", csat: 88, fcr: 77, ahtSeconds: 250, createdAt: "c", updatedAt: "c" },
    ];
    expect(kpiSeries(entries.filter((row) => row.employeeId === "e1"), "csat").map((row) => row.value)).toEqual([70, 88]);
    const team = teamKpiSnapshot(entries, "2026-12-21", 7);
    expect(team.source).toBe("team");
    expect(team.csat).toBe(90);
    const average = teamKpiSnapshot(entries.filter((row) => row.employeeId != null), "2026-12-21", 30);
    expect(average.source).toBe("average");
    expect(average.csat).toBe(79);
  });
});

describe("coaching follow-up auto-creation", () => {
  it("creates a linked follow-up when asked and from the row action", async () => {
    const { api } = createLocalApi(memoryStorage());
    const anna = await api.createEmployee({ name: "Anna" });
    const created = await api.createCoachingSession({
      employeeId: anna.id,
      kind: "qa",
      date: "2026-12-20",
      notes: "Lyssnade på samtal",
      actionItems: "Öva hälsningsfras",
      score: 3,
      caseId: "12345",
      createFollowUp: true,
    });
    expect(created.followUp?.employeeId).toBe(anna.id);
    expect(created.followUp?.title).toBe("Öva hälsningsfras");
    expect(created.session.followUpReminderId).toBe(created.followUp?.id);
    expect(needsCoachingFollowUp(created.session)).toBe(false);
    expect((await api.followUps()).some((row) => row.id === created.followUp?.id && !row.done)).toBe(true);

    const later = await api.createCoachingSession({
      employeeId: anna.id,
      kind: "development",
      notes: "Behöver mer struktur",
      actionItems: "Boka extra QA",
    });
    expect(needsCoachingFollowUp(later.session)).toBe(true);
    const linked = await api.createCoachingFollowUp(later.session.id);
    expect(linked.session.followUpReminderId).toBe(linked.followUp.id);
    expect(coachingFollowUpTitle(later.session)).toBe("Boka extra QA");
  });

  it("counts a coaching session toward 1:1 tracking", async () => {
    const { api } = createLocalApi(memoryStorage());
    const anna = await api.createEmployee({ name: "Anna" });
    expect(anna.oneOnOneOverdue).toBe(true);
    await api.createCoachingSession({ employeeId: anna.id, kind: "coaching", notes: "1:1 coaching" });
    const fresh = await api.employee(anna.id);
    expect(fresh.lastOneOnOneOn).toBeTruthy();
    expect(fresh.oneOnOneOverdue).toBe(false);
    expect(fresh.coachingSessions).toHaveLength(1);
  });
});

describe("onboarding progress and template seeding", () => {
  it("seeds the default nine-item Swedish template for new employees", async () => {
    const { api } = createLocalApi(memoryStorage());
    expect((await api.onboardingTemplate()).map((item) => item.label)).toEqual(DEFAULT_ONBOARDING_TEMPLATE.map((item) => item.label));
    const anna = await api.createEmployee({ name: "Anna" });
    const detail = await api.employee(anna.id);
    expect(detail.onboardingItems).toHaveLength(9);
    expect(detail.onboardingItems[0]?.label).toBe("Välkomstsamtal och rundtur");
    expect(detail.onboardingItems[8]?.dueDayOffset).toBe(90);
    expect(onboardingProgress(detail.onboardingItems)).toEqual({ done: 0, total: 9, percent: 0 });

    await api.patchOnboardingItem(detail.onboardingItems[0]!.id, { done: true });
    const after = await api.employee(anna.id);
    expect(after.onboardingItems[0]?.done).toBe(true);
    expect(after.onboardingItems[0]?.doneAt).toBeTruthy();
    expect(onboardingProgress(after.onboardingItems)).toEqual({ done: 1, total: 9, percent: 11 });
  });

  it("seeds on demand from an edited template and can hide a finished list", async () => {
    const { api, importBackup, exportBackup } = createLocalApi(memoryStorage());
    await importBackup(JSON.stringify({ ...r1Backup, responseTemplates: [] }));
    await api.saveOnboardingTemplate([{ label: "Bara en punkt", dueDayOffset: 0, sortOrder: 0 }]);
    const before = await api.employee("e1");
    expect(before.onboardingItems).toEqual([]);
    const seeded = await api.seedOnboarding("e1");
    expect(seeded.map((item) => item.label)).toEqual(["Bara en punkt"]);
    await api.patchOnboardingItem(seeded[0]!.id, { done: true });
    const hidden = await api.setOnboardingHidden("e1", true);
    expect(hidden.hideOnboardingWhenDone).toBe(true);
    const exported = JSON.parse(await exportBackup()) as { onboardingTemplate: { label: string }[]; onboardingItems: unknown[] };
    expect(exported.onboardingTemplate[0]?.label).toBe("Bara en punkt");
    expect(exported.onboardingItems).toHaveLength(1);
    expect(seedOnboardingItems("x", DEFAULT_ONBOARDING_TEMPLATE, () => "id")).toHaveLength(9);
  });
});

describe("R1/R2A → R2B backup import", () => {
  it("imports a Release 1 backup with empty Drop 2B collections and the default template", async () => {
    const parsed = parseBackup(r1Backup);
    expect(parsed.coachingSessions).toEqual([]);
    expect(parsed.kpiEntries).toEqual([]);
    expect(parsed.onboardingItems).toEqual([]);
    expect(parsed.onboardingTemplate).toHaveLength(9);
    expect(parsed.employees[0]?.hideOnboardingWhenDone).toBe(false);

    const { api, importBackup, exportBackup } = createLocalApi(memoryStorage());
    await importBackup(JSON.stringify(r1Backup));
    expect(await api.coachingSessions()).toEqual([]);
    expect(await api.kpiEntries()).toEqual([]);
    expect((await api.employee("e1")).onboardingItems).toEqual([]);
    const exported = JSON.parse(await exportBackup()) as {
      coachingSessions: unknown[];
      kpiEntries: unknown[];
      onboardingItems: unknown[];
      onboardingTemplate: unknown[];
    };
    expect(exported.coachingSessions).toEqual([]);
    expect(exported.kpiEntries).toEqual([]);
    expect(exported.onboardingItems).toEqual([]);
    expect(exported.onboardingTemplate).toHaveLength(9);
  });

  it("imports a Drop 2A backup that already has response templates", async () => {
    const r2a = {
      ...r1Backup,
      employees: [{ ...r1Backup.employees[0], birthday: "12-17", startDate: "2025-01-03", startedOn: "2025-01-03" }],
      responseTemplates: [{
        id: "r1", title: "Hälsning", category: "allmänt", body: "Hej!", usageCount: 1, lastUsedAt: null, sortOrder: 0,
        createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
      }],
    };
    const parsed = parseBackup(r2a);
    expect(parsed.responseTemplates).toHaveLength(1);
    expect(parsed.coachingSessions).toEqual([]);
    expect(parsed.kpiEntries).toEqual([]);
    expect(parsed.onboardingItems).toEqual([]);
    expect(parsed.onboardingTemplate.map((item) => item.label)[0]).toBe("Välkomstsamtal och rundtur");

    const { api, importBackup } = createLocalApi(memoryStorage());
    await importBackup(JSON.stringify(r2a));
    expect((await api.responseTemplates())[0]?.title).toBe("Hälsning");
    expect(await api.kpiEntries()).toEqual([]);
    const anna = await api.employee("e1");
    expect(anna.birthday).toBe("12-17");
    expect(anna.coachingSessions).toEqual([]);
  });
});
