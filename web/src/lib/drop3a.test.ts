import { describe, expect, it } from "vitest";
import { createLocalApi, parseBackup, type KeyValueStorage } from "../api/local";
import type { Absence, BreakSlot, Employee, FollowUp, Incident, Shift, WorkArea } from "../api/types";
import { coverageCandidates, detectBreakDips } from "./breaks";
import { handoverIncidentLines, incidentTeamUpdate } from "./incidents";
import { followUpsForToday } from "./service";
import { materializedSkillLevels, migrateLanguagesFromSkills, skillLevelOf, withSkillLevel } from "./skills";
import { stockholmDateTime } from "./time";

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
    skills: "svenska, engelska", goals: "", workAreaIds: [], lastOneOnOneOn: null, oneOnOneIntervalDays: 14,
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  }],
  workAreas: [{ id: "a1", name: "Telefon", minStaff: 1, archived: false, sort: 0, createdAt: "2026-12-01T00:00:00.000Z" }],
  shifts: [],
  absences: [],
  coaching: [],
  followUps: [{
    id: "f1", title: "Ring kund", remindAt: "2026-12-21T08:00:00.000Z", allDay: true, employeeId: "e1", workAreaId: "a1",
    repeat: "none", tag: null, caseId: null, done: false, completedAt: null, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  }],
  tasks: [],
  notes: [],
  templates: [],
  checklist: { enabled: { morning: true, handover: true }, ticks: {} },
};

function employee(partial: Partial<Employee> & Pick<Employee, "id" | "name">): Employee {
  return {
    roleTitle: null, phone: null, email: null, active: true, startedOn: null, birthday: null, startDate: null,
    skills: "", goals: "", workAreaIds: [], skillLevels: [], languageLevels: [], lastOneOnOneOn: null,
    oneOnOneIntervalDays: 14, daysSinceLastOneOnOne: null, oneOnOneOverdue: true, hideOnboardingWhenDone: false,
    createdAt: "", updatedAt: "",
    ...partial,
  };
}

describe("break-dip detection", () => {
  const area: WorkArea = { id: "tel", name: "Telefon", minStaff: 1, archived: false, sort: 0, createdAt: "" };
  const anna = employee({ id: "anna", name: "Anna", skillLevels: [{ workAreaId: "tel", level: "certified" }] });
  const shift: Shift = {
    id: "s1", employeeId: "anna", workAreaId: "tel",
    startsAt: stockholmDateTime("2026-12-21", "08:00").toISOString(),
    endsAt: stockholmDateTime("2026-12-21", "16:00").toISOString(),
    note: null,
  };
  const lunch: BreakSlot = {
    id: "b1", employeeId: "anna", date: "2026-12-21", kind: "lunch", startsAt: "12:00", endsAt: "12:30",
    workAreaId: "tel", createdAt: "", updatedAt: "",
  };

  it("flags a dip only when breaks drop coverage below minStaff", () => {
    const dips = detectBreakDips({
      date: "2026-12-21",
      areas: [area],
      shifts: [shift],
      absences: [],
      breaks: [lunch],
      employees: [anna],
      now: stockholmDateTime("2026-12-21", "09:00"),
    });
    expect(dips).toHaveLength(1);
    expect(dips[0]).toMatchObject({ areaName: "Telefon", startsAt: "12:00", endsAt: "12:30", assignedCount: 0, minStaff: 1 });
  });

  it("does not flag a dip when another agent still covers the area", () => {
    const bo = employee({ id: "bo", name: "Bo" });
    const dips = detectBreakDips({
      date: "2026-12-21",
      areas: [area],
      shifts: [shift, { ...shift, id: "s2", employeeId: "bo" }],
      absences: [],
      breaks: [lunch],
      employees: [anna, bo],
      now: stockholmDateTime("2026-12-21", "09:00"),
    });
    expect(dips).toEqual([]);
  });
});

describe("coverage candidate ranking", () => {
  it("ranks certified agents ahead of trainees and skips people already on the area", () => {
    const areas: WorkArea[] = [
      { id: "tel", name: "Telefon", minStaff: 1, archived: false, sort: 0, createdAt: "" },
      { id: "chatt", name: "Chatt", minStaff: 1, archived: false, sort: 1, createdAt: "" },
    ];
    const employees = [
      employee({ id: "a", name: "Anna", skillLevels: [{ workAreaId: "tel", level: "training" }] }),
      employee({ id: "b", name: "Bo", skillLevels: [{ workAreaId: "tel", level: "certified" }] }),
      employee({ id: "c", name: "Cia", skillLevels: [{ workAreaId: "tel", level: "certified" }] }),
      employee({ id: "d", name: "Dan", skillLevels: [{ workAreaId: "tel", level: "certified" }] }),
    ];
    const shifts: Shift[] = [
      { id: "1", employeeId: "a", workAreaId: "chatt", startsAt: stockholmDateTime("2026-12-21", "08:00").toISOString(), endsAt: stockholmDateTime("2026-12-21", "16:00").toISOString(), note: null },
      { id: "2", employeeId: "b", workAreaId: "chatt", startsAt: stockholmDateTime("2026-12-21", "08:00").toISOString(), endsAt: stockholmDateTime("2026-12-21", "16:00").toISOString(), note: null },
      { id: "3", employeeId: "c", workAreaId: "tel", startsAt: stockholmDateTime("2026-12-21", "08:00").toISOString(), endsAt: stockholmDateTime("2026-12-21", "16:00").toISOString(), note: null },
    ];
    const absences: Absence[] = [];
    const ranked = coverageCandidates({ areaId: "tel", date: "2026-12-21", employees, shifts, absences, areas, now: stockholmDateTime("2026-12-21", "10:00") });
    expect(ranked.availableToday.map((row) => row.employee.name)).toEqual(["Bo", "Anna"]);
    expect(ranked.availableToday[0]?.currentAreaName).toBe("Chatt");
    expect(ranked.certifiedOffToday.map((row) => row.employee.name)).toEqual(["Dan"]);
  });
});

describe("incident handover text and team-update formatting", () => {
  const areas: WorkArea[] = [{ id: "tel", name: "Telefon", minStaff: 1, archived: false, sort: 0, createdAt: "" }];
  const incident: Incident = {
    id: "i1", title: "Köstopp", startedAt: stockholmDateTime("2026-12-21", "09:12").toISOString(), resolvedAt: null,
    workAreaIds: ["tel"], workaround: "Använd chatten", ticketId: "4455", createdAt: "", updatedAt: "",
  };

  it("formats the team update in Swedish", () => {
    expect(incidentTeamUpdate(incident, areas)).toBe(
      "Driftstörning: Köstopp. Start 09:12. Påverkar: Telefon. Tillfällig lösning: Använd chatten. Ärende #4455.",
    );
  });

  it("includes active and resolved-today incidents in the handover section", () => {
    const resolved: Incident = {
      ...incident, id: "i2", title: "Mejl nere", resolvedAt: stockholmDateTime("2026-12-21", "10:00").toISOString(),
    };
    const lines = handoverIncidentLines([incident, resolved], areas, "2026-12-21");
    expect(lines[0]).toBe("Driftstörningar");
    expect(lines.some((line) => line.includes("Pågående") && line.includes("Köstopp"))).toBe(true);
    expect(lines.some((line) => line.includes("Avslutad 10:00") && line.includes("Mejl nere"))).toBe(true);
    expect(handoverIncidentLines([], areas, "2026-12-21")).toEqual([]);
  });
});

describe("VIP pinning and repeat carry-over", () => {
  it("pins open VIP follow-ups first on Idag even when they are not due today", () => {
    const rows: FollowUp[] = [
      { id: "1", title: "Vanlig", remindAt: stockholmDateTime("2026-12-21", "09:00").toISOString(), allDay: false, employeeId: null, workAreaId: null, repeat: "none", tag: null, caseId: null, vip: false, done: false, completedAt: null, createdAt: "", updatedAt: "" },
      { id: "2", title: "VIP senare", remindAt: stockholmDateTime("2026-12-24", "09:00").toISOString(), allDay: false, employeeId: null, workAreaId: null, repeat: "none", tag: null, caseId: null, vip: true, done: false, completedAt: null, createdAt: "", updatedAt: "" },
    ];
    expect(followUpsForToday(rows, "2026-12-21", stockholmDateTime("2026-12-21", "08:00")).map((row) => row.id)).toEqual(["2", "1"]);
  });

  it("carries VIP across a recurring spawn", async () => {
    const { api } = createLocalApi(memoryStorage());
    const created = await api.createFollowUp({ title: "VIP-kund", remindAt: "2026-12-21", allDay: true, repeat: "daily", vip: true });
    expect(created.vip).toBe(true);
    const done = await api.completeFollowUp(created.id);
    expect(done.next?.vip).toBe(true);
    expect(done.next?.title).toBe("VIP-kund");
  });
});

describe("skill-level migration", () => {
  it("migrates free-text languages to certified without dropping the original skills string", () => {
    expect(migrateLanguagesFromSkills("svenska, engelska")).toEqual({
      languageLevels: [{ language: "Svenska", level: "certified" }, { language: "Engelska", level: "certified" }],
      leftoverSkills: "",
    });
    const parsed = parseBackup(r1Backup);
    expect(parsed.employees[0]?.skills).toBe("svenska, engelska");
    expect(parsed.employees[0]?.languageLevels).toEqual([
      { language: "Svenska", level: "certified" },
      { language: "Engelska", level: "certified" },
    ]);
    expect(parsed.employees[0]?.skillLevels).toEqual([]);
    expect(skillLevelOf({ skillLevels: [], workAreaIds: ["a1"] }, "a1")).toBe("certified");
    const next = withSkillLevel(materializedSkillLevels({ skillLevels: [], workAreaIds: ["a1"] }), "chatt", "training");
    expect(next).toEqual([
      { workAreaId: "a1", level: "certified" },
      { workAreaId: "chatt", level: "training" },
    ]);
  });
});

describe("R1/R2 → schemaVersion 3 backup import", () => {
  it("imports Release 1, Drop 2A and Drop 2B backups with Drop 3A defaults", async () => {
    const r2a = {
      ...r1Backup,
      employees: [{ ...r1Backup.employees[0], birthday: "12-17", startDate: "2025-01-03", startedOn: "2025-01-03" }],
      responseTemplates: [{
        id: "r1", title: "Hälsning", category: "allmänt", body: "Hej!", usageCount: 1, lastUsedAt: null, sortOrder: 0,
        createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
      }],
    };
    const r2b = {
      ...r2a,
      coachingSessions: [],
      kpiEntries: [],
      onboardingItems: [],
      onboardingTemplate: [{ label: "Bara en punkt", dueDayOffset: 0, sortOrder: 0 }],
    };
    for (const backup of [r1Backup, r2a, r2b]) {
      const parsed = parseBackup(backup);
      expect(parsed.schemaVersion).toBe(3);
      expect(parsed.incidents).toEqual([]);
      expect(parsed.breaks).toEqual([]);
      expect(parsed.quickCaptures).toEqual([]);
      expect(parsed.contactTrends).toEqual([]);
      expect(parsed.followUps[0]?.vip).toBe(false);
      expect(parsed.employees[0]?.skillLevels).toEqual([]);
    }

    const dangling = parseBackup({
      ...r2b,
      schemaVersion: 3,
      incidents: [{
        id: "i1", title: "Fel", startedAt: "2026-12-21T08:00:00.000Z", resolvedAt: null,
        workAreaIds: ["missing", "a1"], workaround: "", createdAt: "x", updatedAt: "x",
      }],
      breaks: [{
        id: "b1", employeeId: "gone", date: "2026-12-21", kind: "break", startsAt: "10:00", endsAt: "10:15",
        createdAt: "x", updatedAt: "x",
      }],
    });
    expect(dangling.incidents[0]?.workAreaIds).toEqual(["a1"]);
    expect(dangling.breaks).toEqual([]);

    const { api, importBackup, exportBackup } = createLocalApi(memoryStorage());
    await importBackup(JSON.stringify(r2b));
    expect(await api.incidents()).toEqual([]);
    expect(await api.breaks()).toEqual([]);
    expect((await api.followUps())[0]?.vip).toBe(false);
    const exported = JSON.parse(await exportBackup()) as { schemaVersion: number; incidents: unknown[]; breaks: unknown[] };
    expect(exported.schemaVersion).toBe(3);
    expect(exported.incidents).toEqual([]);
    expect(exported.breaks).toEqual([]);
  });
});
