import { describe, expect, it } from "vitest";
import { createLocalApi, parseBackup, type KeyValueStorage } from "../api/local";
import type { Employee, FollowUp, Note, ResponseTemplate, Task, WorkArea } from "../api/types";
import {
  celebrationsFor, formatBirthday, formatStartDate, isLeapYear, nextAnniversary, observedMonthDay, parseBirthday,
} from "./celebrations";
import { buildIcs, escapeIcsText, foldIcsLine, followUpIcs, weekCalendarIcs } from "./ics";
import { foldSearch, searchApp } from "./search";
import { stockholmDateTime } from "./time";

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function employee(partial: Partial<Employee> & Pick<Employee, "id" | "name">): Employee {
  return {
    roleTitle: null,
    phone: null,
    email: null,
    active: true,
    startedOn: null,
    birthday: null,
    startDate: null,
    skills: "",
    goals: "",
    workAreaIds: [],
    lastOneOnOneOn: null,
    oneOnOneIntervalDays: 14,
    daysSinceLastOneOnOne: null,
    oneOnOneOverdue: true,
    hideOnboardingWhenDone: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

describe("celebrations and leap years", () => {
  it("treats 29 Feb as 28 Feb in non-leap years", () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2025)).toBe(false);
    expect(isLeapYear(2026)).toBe(false);
    expect(observedMonthDay(2024, 2, 29)).toBe("2024-02-29");
    expect(observedMonthDay(2025, 2, 29)).toBe("2025-02-28");
    expect(parseBirthday("02-29")).toEqual({ month: 2, day: 29 });
    expect(formatBirthday("12-17")).toBe("17 dec");
  });

  it("shows birthday and anniversary banners for today and tomorrow only", () => {
    const today = "2026-12-17";
    const rows = celebrationsFor([
      employee({ id: "a", name: "Anna", birthday: "12-17" }),
      employee({ id: "b", name: "Bo", birthday: "12-18" }),
      employee({ id: "c", name: "Cia", birthday: "12-19" }),
      employee({ id: "d", name: "Dan", startDate: "2024-12-17", startedOn: "2024-12-17" }),
      employee({ id: "e", name: "Eva", startDate: "2025-12-18", startedOn: "2025-12-18" }),
      employee({ id: "f", name: "Fia", startDate: "2026-12-17", startedOn: "2026-12-17" }),
    ], today);
    expect(rows.map((row) => row.label)).toEqual([
      "🎂 Anna fyller år idag",
      "🎉 Dan · 2 år på jobbet idag",
      "🎂 Bo fyller år imorgon",
      "🎉 Eva · 1 år på jobbet imorgon",
    ]);
    expect(celebrationsFor([employee({ id: "z", name: "Zed" })], today)).toEqual([]);
  });

  it("celebrates a 29 Feb birthday on 28 Feb when the year is not a leap year", () => {
    const rows = celebrationsFor([
      employee({ id: "leap", name: "Kim", birthday: "02-29" }),
    ], "2025-02-28");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.label).toBe("🎂 Kim fyller år idag");
    expect(celebrationsFor([employee({ id: "leap", name: "Kim", birthday: "02-29" })], "2024-02-28")[0]?.label).toBe("🎂 Kim fyller år imorgon");
    expect(celebrationsFor([employee({ id: "leap", name: "Kim", birthday: "02-29" })], "2024-02-29")[0]?.daysUntil).toBe(0);
    expect(celebrationsFor([employee({ id: "leap", name: "Kim", birthday: "02-29" })], "2025-02-27")[0]?.label).toBe("🎂 Kim fyller år imorgon");
  });

  it("formats start date with the next anniversary", () => {
    expect(formatStartDate("2025-01-03", "2026-12-20")).toBe("3 jan 2025 · 2 år 3 jan");
    expect(nextAnniversary("2025-01-03", "2026-12-20")).toEqual({ date: "2027-01-03", years: 2 });
  });
});

describe("RFC 5545 calendar export", () => {
  const follow: FollowUp = {
    id: "11111111-1111-4111-8111-111111111111",
    title: "Ring kund; återkoppla, tack",
    remindAt: stockholmDateTime("2026-12-16", "14:30").toISOString(),
    allDay: false,
    employeeId: null,
    workAreaId: null,
    repeat: "none",
    tag: null,
    caseId: "12345",
    done: false,
    completedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  it("escapes text and folds lines at 75 octets with CRLF", () => {
    expect(escapeIcsText("a;b,c\\d\ne")).toBe("a\\;b\\,c\\\\d\\ne");
    const folded = foldIcsLine(`SUMMARY:${"å".repeat(80)}`);
    expect(folded.includes("\r\n ")).toBe(true);
    for (const line of folded.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it("writes a follow-up event with Ärende-ID, alarm and CRLF endings", () => {
    const ics = followUpIcs(follow, [], [], new Date("2026-12-16T08:00:00.000Z"));
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("VERSION:2.0\r\n");
    expect(ics).toContain("SUMMARY:Ring kund\\; återkoppla\\, tack\r\n");
    expect(ics).toContain("DESCRIPTION:Ärende-ID: 12345\r\n");
    expect(ics).toContain("DTSTART:20261216T133000Z\r\n");
    expect(ics).toContain("DTEND:20261216T140000Z\r\n");
    expect(ics).toContain("BEGIN:VALARM\r\n");
    expect(ics).toContain("TRIGGER:-PT15M\r\n");
    expect(ics).not.toMatch(/(?<!\r)\n/);
  });

  it("exports open follow-ups and current-week shifts together", () => {
    const ics = weekCalendarIcs(
      [follow, { ...follow, id: "done", done: true, title: "Klar" }],
      [{
        id: "shift-1",
        employeeId: "anna",
        startsAt: stockholmDateTime("2026-12-16", "07:00").toISOString(),
        endsAt: stockholmDateTime("2026-12-16", "15:00").toISOString(),
        workAreaId: null,
        note: "Kö",
      }],
      [employee({ id: "anna", name: "Anna" })],
      [],
      "2026-12-16",
      new Date("2026-12-16T08:00:00.000Z"),
    );
    expect(ics).toContain("SUMMARY:Ring kund\\; återkoppla\\, tack");
    expect(ics).toContain("SUMMARY:Anna");
    expect(ics).not.toContain("SUMMARY:Klar");
    expect(buildIcs([])).toContain("BEGIN:VCALENDAR\r\n");
  });
});

describe("diacritic-insensitive global search", () => {
  const data = {
    employees: [employee({ id: "e1", name: "Malin Öberg", roleTitle: "Rådgivare", skills: "svenska" })],
    followUps: [{
      id: "f1", title: "Återkoppla kund", remindAt: "2026-12-16T00:00:00.000Z", allDay: true, employeeId: null, workAreaId: null,
      repeat: "none" as const, tag: null, caseId: "Ärende-9", done: false, completedAt: null, createdAt: "", updatedAt: "",
    }],
    tasks: [{
      id: "t1", assigneeId: null, title: "Kolla ärendet", description: "Chattkö idag", status: "todo" as const, priority: "normal" as const,
      dueAt: null, allDay: true, completedAt: null, createdAt: "", updatedAt: "",
    }],
    notes: [{
      id: "n1", employeeId: null, workAreaId: null, tag: null, title: "Möte", body: "Prata om ärendet", pinned: false, createdAt: "", updatedAt: "",
    }] satisfies Note[],
    templates: [{
      id: "r1", title: "Hälsning", category: "allmänt", body: "Hej!", usageCount: 0, lastUsedAt: null, sortOrder: 0, createdAt: "", updatedAt: "",
    }] satisfies ResponseTemplate[],
    areas: [{ id: "a1", name: "Eskaleringar", minStaff: 1, archived: false, sort: 0, createdAt: "" }] satisfies WorkArea[],
  };

  it("folds case and diacritics and keeps the required group order", () => {
    expect(foldSearch("Sök")).toBe("sok");
    expect(foldSearch("Malmö")).toBe(foldSearch("malmo"));
    const groups = searchApp("a", data);
    expect(groups.map((group) => group.label)).toEqual([
      "Medarbetare", "Uppföljningar", "Uppgifter", "Anteckningar", "Snabbsvar", "Arbetsområden",
    ]);
    expect(searchApp("oberg", data)[0]?.hits[0]?.title).toBe("Malin Öberg");
    expect(searchApp("arende-9", data).some((group) => group.id === "followUps")).toBe(true);
    expect(searchApp("halsning", data).some((group) => group.id === "templates")).toBe(true);
    expect(searchApp("zzzz", data)).toEqual([]);
    expect(searchApp("", data)).toEqual([]);
  });
});

describe("Release 1 backup import", () => {
  it("imports a Release 1 backup with empty templates and null dates", async () => {
    const r1 = {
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
    const parsed = parseBackup(r1);
    expect(parsed.responseTemplates).toEqual([]);
    expect(parsed.employees[0]?.birthday).toBeNull();
    expect(parsed.employees[0]?.startDate).toBeNull();

    const { api, importBackup, exportBackup } = createLocalApi(memoryStorage());
    await importBackup(JSON.stringify(r1));
    const anna = await api.employee("e1");
    expect(anna.birthday).toBeNull();
    expect(anna.startDate).toBeNull();
    expect(await api.responseTemplates()).toEqual([]);
    const exported = JSON.parse(await exportBackup()) as { responseTemplates: unknown[]; employees: { birthday: null; startDate: null }[] };
    expect(exported.responseTemplates).toEqual([]);
    expect(exported.employees[0]?.birthday).toBeNull();
    expect(exported.employees[0]?.startDate).toBeNull();
  });

  it("maps a Release 1 startedOn value onto startDate", () => {
    const parsed = parseBackup({
      version: 2,
      user: { id: "u1", name: "Leo" },
      employees: [{ id: "e1", name: "Bo", startedOn: "2025-01-03" }],
      workAreas: [], shifts: [], absences: [], coaching: [], followUps: [], tasks: [], notes: [], templates: [],
      checklist: { enabled: { morning: true, handover: true }, ticks: {} },
    });
    expect(parsed.employees[0]?.startDate).toBe("2025-01-03");
    expect(parsed.employees[0]?.startedOn).toBe("2025-01-03");
    expect(parsed.employees[0]?.birthday).toBeNull();
    expect(parsed.responseTemplates).toEqual([]);
  });

  it("seeds four Swedish quick replies only on first load", async () => {
    const { api } = createLocalApi(memoryStorage());
    const rows = await api.responseTemplates();
    expect(rows.map((row) => row.title)).toEqual(["Hälsning", "Vi återkommer", "Eskalering", "Avslut"]);
    expect(rows[0]?.body).toBe("Hej! Tack för att du kontaktar oss. Hur kan jag hjälpa dig idag?");
  });
});
