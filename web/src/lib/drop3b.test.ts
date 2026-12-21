import { describe, expect, it } from "vitest";
import { createLocalApi, parseBackup, type KeyValueStorage } from "../api/local";
import type { Absence, CoachingEntry, ContactTrend, ContactTrendCount, Employee, FollowUp, Incident, KpiEntry, TeamPulse } from "../api/types";
import { formatWeekDelta, weekOverWeekDelta } from "./contactTrends";
import { looksLikePhone } from "./escalationContacts";
import { inboxCaptures } from "./quickCaptures";
import { pulseCounts, pulseOnDate, upsertPulseList } from "./teamPulse";
import { compileWeeklyReport } from "./weeklyReport";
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
    skills: "", goals: "", workAreaIds: [], lastOneOnOneOn: null, oneOnOneIntervalDays: 14,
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
    oneOnOneIntervalDays: 14, daysSinceLastOneOnOne: null, oneOnOneOverdue: false, hideOnboardingWhenDone: false,
    createdAt: "", updatedAt: "",
    ...partial,
  };
}

describe("ISO-week Veckorapport aggregation and Swedish formatting", () => {
  it("compiles a Swedish weekly report and omits empty sections", () => {
    const monday = "2026-12-21";
    const absences: Absence[] = [
      { id: "ab1", employeeId: "e1", kind: "sick", startsOn: "2026-12-21", endsOn: "2026-12-22", note: null, createdAt: "" },
      { id: "ab2", employeeId: "e1", kind: "vab", startsOn: "2026-12-23", endsOn: "2026-12-23", note: null, createdAt: "" },
    ];
    const followUps: FollowUp[] = [
      { id: "esc1", title: "Eskalera", remindAt: stockholmDateTime("2026-12-22", "09:00").toISOString(), allDay: false, employeeId: null, workAreaId: null, repeat: "none", tag: "escalation", caseId: null, done: false, completedAt: null, createdAt: stockholmDateTime("2026-12-22", "08:00").toISOString(), updatedAt: "" },
      { id: "fu1", title: "Klar", remindAt: stockholmDateTime("2026-12-21", "09:00").toISOString(), allDay: true, employeeId: null, workAreaId: null, repeat: "none", tag: null, caseId: null, done: true, completedAt: stockholmDateTime("2026-12-21", "10:00").toISOString(), createdAt: stockholmDateTime("2026-12-20", "10:00").toISOString(), updatedAt: "" },
      { id: "fu2", title: "Sen", remindAt: stockholmDateTime("2026-12-20", "09:00").toISOString(), allDay: true, employeeId: null, workAreaId: null, repeat: "none", tag: null, caseId: null, done: false, completedAt: null, createdAt: stockholmDateTime("2026-12-19", "10:00").toISOString(), updatedAt: "" },
    ];
    const employees = [employee({ id: "e1", name: "Anna", oneOnOneOverdue: true })];
    const coaching: CoachingEntry[] = [
      { id: "c1", employeeId: "e1", kind: "one_on_one", body: "Samtal", occurredAt: stockholmDateTime("2026-12-23", "11:00").toISOString(), createdAt: "" },
    ];
    const kpiEntries: KpiEntry[] = [
      { id: "k0", date: "2026-12-16", employeeId: null, csat: 90, fcr: 80, ahtSeconds: 240, createdAt: "", updatedAt: "" },
      { id: "k1", date: "2026-12-22", employeeId: null, csat: 92, fcr: 78, ahtSeconds: 252, createdAt: "", updatedAt: "" },
    ];
    const incidents: Incident[] = [
      { id: "i1", title: "Köstopp", startedAt: stockholmDateTime("2026-12-22", "09:00").toISOString(), resolvedAt: stockholmDateTime("2026-12-22", "10:12").toISOString(), workAreaIds: [], workaround: "", createdAt: "", updatedAt: "" },
    ];
    const contactTrends: ContactTrend[] = [
      { id: "t1", label: "Faktura", archived: false, sortOrder: 0, createdAt: "", updatedAt: "" },
      { id: "t2", label: "Leverans", archived: false, sortOrder: 1, createdAt: "", updatedAt: "" },
    ];
    const contactTrendCounts: ContactTrendCount[] = [
      { trendId: "t1", weekStart: monday, count: 12 },
      { trendId: "t2", weekStart: monday, count: 8 },
    ];
    const teamPulses: TeamPulse[] = [
      { id: "p1", date: "2026-12-21", mood: "calm", updatedAt: "2026-12-21T16:00:00.000Z" },
      { id: "p2", date: "2026-12-22", mood: "busy", updatedAt: "2026-12-22T16:00:00.000Z" },
    ];

    const text = compileWeeklyReport({
      monday, absences, followUps, employees, coaching, kpiEntries, incidents, contactTrends, contactTrendCounts, teamPulses,
      now: stockholmDateTime("2026-12-24", "12:00"),
    });

    expect(text.startsWith("Veckorapport v. 52 (21–27 dec)")).toBe(true);
    expect(text).toContain("Frånvaro: 2 tillfällen (Sjuk 1, VAB 1)");
    expect(text).toContain("Eskaleringar: 1 öppnade, 1 öppna");
    expect(text).toContain("Uppföljningar: 1 klara, 2 öppna, 2 försenade");
    expect(text).toContain("1:1: 1 genomförda, Anna väntar på 1:1");
    expect(text).toContain("KPI: CSAT 92 % (↑2), FCR 78 % (↓2), AHT 4:12");
    expect(text).toContain("Driftstörningar: 1 (Köstopp 1 h 12 min)");
    expect(text).toContain("Kundtrender: Faktura 12, Leverans 8");
    expect(text).toContain("Team-puls: Lugnt 1 · Normalt 0 · Hektiskt 1");

    const empty = compileWeeklyReport({
      monday, absences: [], followUps: [], employees: [employee({ id: "e2", name: "Bo" })], coaching: [],
      kpiEntries: [], incidents: [], contactTrends: [], contactTrendCounts: [], teamPulses: [],
    });
    expect(empty).toBe("Veckorapport v. 52 (21–27 dec)");
  });
});

describe("Kundtrender week-over-week deltas", () => {
  it("formats Swedish up and down deltas against the previous Monday week", () => {
    const counts: ContactTrendCount[] = [
      { trendId: "t1", weekStart: "2026-12-14", count: 4 },
      { trendId: "t1", weekStart: "2026-12-21", count: 7 },
      { trendId: "t2", weekStart: "2026-12-21", count: 1 },
    ];
    expect(weekOverWeekDelta(counts, "2026-12-21")).toBe(4);
    expect(formatWeekDelta(4)).toBe("↑4 mot förra veckan");
    expect(formatWeekDelta(-2)).toBe("↓2 mot förra veckan");
    expect(formatWeekDelta(0)).toBeNull();
  });
});

describe("Snabbfångst conversion and dismissal", () => {
  it("saves inbox items, converts them, and restores a dismissal", async () => {
    const { api } = createLocalApi(memoryStorage());
    const first = await api.createQuickCapture("Ring Anna");
    const second = await api.createQuickCapture("Kolla kön");
    expect(inboxCaptures(await api.quickCaptures()).map((row) => row.text)).toEqual(["Kolla kön", "Ring Anna"]);

    const follow = await api.createFollowUp({ title: first.text, remindAt: "2026-12-21", allDay: true });
    const converted = await api.convertQuickCapture(first.id, { type: "reminder", id: follow.id });
    expect(converted.status).toBe("converted");
    expect(converted.convertedTo).toEqual({ type: "reminder", id: follow.id });

    const dismissed = await api.dismissQuickCapture(second.id);
    expect(dismissed.status).toBe("dismissed");
    expect(inboxCaptures(await api.quickCaptures())).toEqual([]);

    const restored = await api.restoreQuickCapture(second.id);
    expect(restored.status).toBe("inbox");
    expect(inboxCaptures(await api.quickCaptures()).map((row) => row.id)).toEqual([second.id]);
  });
});

describe("Team-puls per-date upsert", () => {
  it("keeps one pulse per Stockholm date and lets the latest choice win", async () => {
    const { api } = createLocalApi(memoryStorage());
    const first = await api.upsertTeamPulse("2026-12-21", "calm", "Lugn morgon");
    const second = await api.upsertTeamPulse("2026-12-21", "busy", "Kö");
    expect(first?.date).toBe("2026-12-21");
    expect(second?.mood).toBe("busy");
    expect(await api.teamPulse("2026-12-21")).toMatchObject({ mood: "busy", note: "Kö" });
    expect((await api.teamPulses()).filter((row) => row.date === "2026-12-21")).toHaveLength(1);

    await api.upsertTeamPulse("2026-12-22", "normal");
    expect(pulseCounts(await api.teamPulses(), "2026-12-21", "2026-12-27")).toEqual({ calm: 0, normal: 1, busy: 1 });

    const cleared = await api.upsertTeamPulse("2026-12-21", null);
    expect(cleared).toBeNull();
    expect(await api.teamPulse("2026-12-21")).toBeNull();

    const merged = upsertPulseList(
      [{ id: "a", date: "2026-12-21", mood: "calm", updatedAt: "1" }],
      { id: "b", date: "2026-12-21", mood: "busy", updatedAt: "2" },
    );
    expect(pulseOnDate(merged, "2026-12-21")?.mood).toBe("busy");
  });
});

describe("Eskaleringskontakter phone detection", () => {
  it("treats Swedish phone numbers as callable and skips email or Teams", () => {
    expect(looksLikePhone("070-123 45 67")).toBe(true);
    expect(looksLikePhone("+46 8 123 456")).toBe(true);
    expect(looksLikePhone("08-123 45 67")).toBe(true);
    expect(looksLikePhone("anna@foretag.se")).toBe(false);
    expect(looksLikePhone("Teams: Teknikjour")).toBe(false);
    expect(looksLikePhone("Kanal Drift")).toBe(false);
  });
});

describe("R1/R2/3A → 3B backup round-trip", () => {
  it("imports older backups with empty Drop 3B collections and round-trips new data", async () => {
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
    const r3a = {
      ...r2b,
      schemaVersion: 3,
      incidents: [],
      breaks: [],
    };

    for (const backup of [r1Backup, r2a, r2b, r3a]) {
      const parsed = parseBackup(backup);
      expect(parsed.schemaVersion).toBe(3);
      expect(parsed.quickCaptures).toEqual([]);
      expect(parsed.teamPulses).toEqual([]);
      expect(parsed.contactTrends).toEqual([]);
      expect(parsed.contactTrendCounts).toEqual([]);
      expect(parsed.escalationContacts).toEqual([]);
    }

    const dangling = parseBackup({
      ...r3a,
      contactTrends: [{ id: "t1", label: "Faktura", workAreaId: "missing", archived: false, sortOrder: 0, createdAt: "x", updatedAt: "x" }],
      contactTrendCounts: [
        { trendId: "t1", weekStart: "2026-12-21", count: 3 },
        { trendId: "gone", weekStart: "2026-12-21", count: 9 },
      ],
      quickCaptures: [{
        id: "q1", text: "Saknad", createdAt: "2026-12-21T08:00:00.000Z", status: "converted",
        convertedTo: { type: "task", id: "missing-task" },
      }],
    });
    expect(dangling.contactTrends[0]?.workAreaId).toBeNull();
    expect(dangling.contactTrendCounts).toEqual([{ trendId: "t1", weekStart: "2026-12-21", count: 3 }]);
    expect(dangling.quickCaptures[0]?.convertedTo).toBeNull();
    expect(dangling.quickCaptures[0]?.status).toBe("inbox");

    const source = createLocalApi(memoryStorage());
    await source.importBackup(JSON.stringify(r3a));
    const capture = await source.api.createQuickCapture("Fånga");
    await source.api.upsertTeamPulse("2026-12-21", "normal", "OK");
    const trend = await source.api.createContactTrend({ label: "Faktura", workAreaId: "a1" });
    await source.api.bumpContactTrend(trend.id, "2026-12-21", 2);
    await source.api.createEscalationContact({ name: "Jour", area: "Teknik", contact: "070-111 22 33", notes: "Kväll" });

    const exported = JSON.parse(await source.exportBackup()) as {
      schemaVersion: number;
      quickCaptures: unknown[];
      teamPulses: unknown[];
      contactTrends: unknown[];
      contactTrendCounts: unknown[];
      escalationContacts: unknown[];
    };
    expect(exported.schemaVersion).toBe(3);
    expect(exported.quickCaptures).toHaveLength(1);
    expect(exported.teamPulses).toHaveLength(1);
    expect(exported.contactTrends).toHaveLength(1);
    expect(exported.contactTrendCounts).toEqual([{ trendId: trend.id, weekStart: "2026-12-21", count: 2 }]);
    expect(exported.escalationContacts).toHaveLength(1);

    const target = createLocalApi(memoryStorage());
    await target.importBackup(JSON.stringify(exported));
    expect((await target.api.quickCaptures())[0]?.id).toBe(capture.id);
    expect(await target.api.teamPulse("2026-12-21")).toMatchObject({ mood: "normal", note: "OK" });
    expect((await target.api.contactTrendCounts("2026-12-21"))[0]?.count).toBe(2);
    expect((await target.api.escalationContacts())[0]?.name).toBe("Jour");
  });
});
