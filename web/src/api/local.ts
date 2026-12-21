import { ApiError } from "./errors";
import type {
  Absence, AbsenceKind, AbsenceWrite, BreakKind, BreakSlot, BreakWrite, ChecklistState, ChecklistTemplateId, CoachingEntry, CoachingKind, CoachingRubric, CoachingSession,
  CoachingSessionKind, CoachingSessionWrite, CoachingWrite, Employee, EmployeeWrite, FollowUp, FollowUpRepeat, FollowUpTag, FollowUpWrite,
  ContactTrend, ContactTrendCount, ContactTrendWrite, EscalationContact, EscalationContactWrite,
  Incident, IncidentWrite, KpiEntry, KpiEntryWrite, LanguageLevel, LeoApi, Note, NoteQuery, NoteTag, NoteWrite, OnboardingItem, OnboardingItemWrite, OnboardingTemplateItem,
  QuickCapture, QuickCaptureStatus, QuickCaptureTarget, ResponseTemplate, ResponseTemplateWrite, RubricScore, Shift, ShiftTemplate, ShiftWrite, SkillLevel, SnoozeKind, Task, TaskPriority, TaskStatus, TaskWrite, TeamPulse, TeamPulseMood, TemplateWrite, User, WorkArea, WorkAreaWrite,
} from "./types";
import { isTeamPulseMood, pulseOnDate } from "../lib/teamPulse";
import { normalizeBirthday, parseBirthday } from "../lib/celebrations";
import { coachingFollowUpTitle, normalizeRubric } from "../lib/coaching";
import { cloneOnboardingTemplate, DEFAULT_ONBOARDING_TEMPLATE, seedOnboardingItems, sortOnboardingItems } from "../lib/onboarding";
import {
  SEEDED_AREAS, absencesOn, buildCoverage, bumpedOneOnOne, checklistDay, emptyChecklist, followUpsForToday, handoverSummary,
  isChecklistItem, nextRemindAt, normalizeCaseId, oneOnOneView, reminderDue, shiftCoversDate, snoozeRemindAt, tasksForDate, withEnabled, withTick,
} from "../lib/service";
import { isSkillLevelValue, migrateLanguagesFromSkills, normalizeLanguageName } from "../lib/skills";
import { addDays, localDate, stockholmDateTime, stockholmToday } from "../lib/time";

export const LOCAL_STORAGE_KEY = "leo.local.v2";

const DEFAULT_TEMPLATES: { name: string; startTime: string; endTime: string }[] = [
  { name: "Morgon", startTime: "07:00", endTime: "15:00" },
  { name: "Eftermiddag", startTime: "15:00", endTime: "23:00" },
  { name: "Natt", startTime: "22:00", endTime: "06:00" },
];

export const DEFAULT_RESPONSE_TEMPLATES: { title: string; category: string; body: string }[] = [
  { title: "Hälsning", category: "allmänt", body: "Hej! Tack för att du kontaktar oss. Hur kan jag hjälpa dig idag?" },
  { title: "Vi återkommer", category: "uppföljning", body: "Tack för ditt tålamod! Vi har tagit emot ditt ärende och återkommer till dig så snart vi har mer information." },
  { title: "Eskalering", category: "eskalering", body: "Jag har skickat ditt ärende vidare till ansvarig avdelning. Vi hör av oss när vi har ett svar. Tack för att du väntar!" },
  { title: "Avslut", category: "allmänt", body: "Tack för att du hörde av dig! Är det något mer jag kan hjälpa dig med? Ha en fin dag!" },
];

const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const ABSENCE_KINDS = new Set<AbsenceKind>(["sick", "vab", "vacation", "leave", "other", "late"]);
const COACHING_KINDS = new Set<CoachingKind>(["praise", "development", "one_on_one", "coaching"]);
const SESSION_KINDS = new Set<CoachingSessionKind>(["coaching", "qa", "praise", "development"]);
const RUBRIC_SCORES = new Set<RubricScore>(["good", "needs_work"]);
const REPEATS = new Set<FollowUpRepeat>(["none", "daily", "weekly", "biweekly", "every4weeks", "monthly"]);
const FOLLOW_TAGS = new Set<FollowUpTag>(["escalation", "callback", "one_on_one", "handover"]);
const NOTE_TAGS = new Set<NoteTag>(["one_on_one", "coaching", "escalation", "handover"]);
const PRIORITIES = new Set<TaskPriority>(["low", "normal", "high"]);
const STATUSES = new Set<TaskStatus>(["todo", "in_progress", "done"]);
const BREAK_KINDS = new Set<BreakKind>(["break", "lunch"]);
const CAPTURE_STATUSES = new Set<QuickCaptureStatus>(["inbox", "converted", "dismissed"]);
const CAPTURE_TARGETS = new Set<QuickCaptureTarget>(["reminder", "task", "note"]);
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type StoredEmployee = Omit<Employee, "daysSinceLastOneOnOne" | "oneOnOneOverdue">;

type Db = {
  version: 2;
  schemaVersion: 3;
  user: User;
  employees: StoredEmployee[];
  workAreas: WorkArea[];
  shifts: Shift[];
  absences: Absence[];
  coaching: CoachingEntry[];
  followUps: FollowUp[];
  tasks: Task[];
  notes: Note[];
  templates: ShiftTemplate[];
  checklist: ChecklistState;
  responseTemplates: ResponseTemplate[];
  coachingSessions: CoachingSession[];
  kpiEntries: KpiEntry[];
  onboardingItems: OnboardingItem[];
  onboardingTemplate: OnboardingTemplateItem[];
  incidents: Incident[];
  breaks: BreakSlot[];
  quickCaptures: QuickCapture[];
  teamPulses: TeamPulse[];
  contactTrends: ContactTrend[];
  contactTrendCounts: ContactTrendCount[];
  escalationContacts: EscalationContact[];
};

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function nowIso(): string {
  return new Date().toISOString();
}

function id(): string {
  return crypto.randomUUID();
}

function invalid(message: string, fields?: Record<string, string>, code = "validation_error"): never {
  throw new ApiError(message, 422, code, fields);
}

function missing(what: string): never {
  throw new ApiError(`${what} hittades inte`, 404, "not_found");
}

function conflict(message: string, code: string): never {
  throw new ApiError(message, 409, code);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function reqString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function birthdayOf(v: unknown, field = "birthday"): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string") invalid("Förväntade MM-DD", { [field]: "Förväntade MM-DD" });
  const parsed = parseBirthday(v.trim());
  if (!parsed) invalid("Förväntade MM-DD", { [field]: "Ogiltigt datum" });
  return normalizeBirthday(v.trim());
}

function startDateOf(row: Record<string, unknown>): string | null {
  const raw = typeof row.startDate === "string" ? row.startDate : typeof row.startedOn === "string" ? row.startedOn : null;
  if (!raw) return null;
  return DATE_ONLY.test(raw) ? raw : null;
}

function assertDateOnly(v: string, field: string): string {
  if (!DATE_ONLY.test(v)) invalid("Förväntade ÅÅÅÅ-MM-DD", { [field]: "Förväntade ÅÅÅÅ-MM-DD" });
  const [ys, ms, ds] = v.split("-");
  const y = Number(ys);
  const m = Number(ms);
  const d = Number(ds);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) {
    invalid("Förväntade ÅÅÅÅ-MM-DD", { [field]: "Ogiltigt datum" });
  }
  return v;
}

function normTime(v: string, field: string): string {
  if (!TIME.test(v)) invalid("Förväntade HH:MM eller HH:MM:SS", { [field]: "Förväntade HH:MM eller HH:MM:SS" });
  return v.length === 5 ? `${v}:00` : v;
}

function hmClock(v: string, field: string): string {
  const clock = v.slice(0, 5);
  if (!HM.test(clock)) invalid("Förväntade HH:MM", { [field]: "Förväntade HH:MM" });
  return clock;
}

function instantIso(v: string, field: string): string {
  if (!DATE_TIME.test(v) || Number.isNaN(Date.parse(v))) {
    invalid("Förväntade en ISO 8601-tidsstämpel", { [field]: "Förväntade en ISO 8601-tidsstämpel" });
  }
  return new Date(v).toISOString();
}

function midnightIso(date: string): string {
  return stockholmDateTime(assertDateOnly(date, "dueAt"), "00:00").toISOString();
}

function lowerBound(v: string | undefined): number | undefined {
  if (!v) return undefined;
  return v.length === 10 ? stockholmDateTime(v, "00:00").getTime() : new Date(v).getTime();
}

function upperBoundExclusive(v: string | undefined): number | undefined {
  if (!v) return undefined;
  return v.length === 10 ? stockholmDateTime(addDays(v, 1), "00:00").getTime() : new Date(v).getTime() + 1;
}

function templateOut(t: ShiftTemplate): ShiftTemplate {
  const startTime = t.startTime.slice(0, 8);
  const endTime = t.endTime.slice(0, 8);
  return { ...t, startTime, endTime, overnight: endTime <= startTime };
}

function nullableText(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== "string") throw new Error("text");
  const trimmed = v.trim();
  return trimmed ? trimmed : null;
}

function minStaffOf(v: unknown, fallback = 1): number {
  if (v == null || v === "") return fallback;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 99) throw new Error("minStaff");
  return v;
}

function startFromWrite(body: EmployeeWrite): string | null {
  const raw = body.startDate !== undefined ? body.startDate : body.startedOn;
  if (raw == null || raw === "") return null;
  return assertDateOnly(raw, body.startDate !== undefined ? "startDate" : "startedOn");
}

function staffCount(v: number | null | undefined, fallback = 1): number {
  if (v == null) return fallback;
  if (!Number.isInteger(v) || v < 0 || v > 99) invalid("Minsta bemanning måste vara ett heltal från 0 till 99", { minStaff: "Ogiltigt tal" });
  return v;
}

function readCaseId(v: string | null | undefined): string | null {
  const value = normalizeCaseId(v);
  if (value && value.length > 40) invalid("Ärendenumret är för långt", { caseId: "Max 40 tecken" });
  return value;
}

function caseIdOf(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string") throw new Error("caseId");
  const id = normalizeCaseId(v);
  if (id && id.length > 40) throw new Error("caseId");
  return id;
}

function stringList(v: unknown): string[] {
  if (v == null) return [];
  if (!Array.isArray(v) || v.some((item) => typeof item !== "string")) throw new Error("list");
  return v as string[];
}

function parseChecklist(raw: unknown): ChecklistState {
  const base = emptyChecklist();
  if (!isRecord(raw)) throw new Error("checklist");
  const enabled = isRecord(raw.enabled) ? raw.enabled : {};
  base.enabled.morning = enabled.morning !== false;
  base.enabled.handover = enabled.handover !== false;
  if (raw.ticks != null) {
    if (!isRecord(raw.ticks)) throw new Error("ticks");
    for (const [date, ids] of Object.entries(raw.ticks)) {
      if (!DATE_ONLY.test(date) || !Array.isArray(ids) || ids.some((item) => typeof item !== "string")) throw new Error("ticks");
      base.ticks[date] = (ids as string[]).filter((item) => isChecklistItem(item));
    }
  }
  return base;
}

function badBackup(): never {
  throw new ApiError("Filen är inte en giltig säkerhetskopia.", 422, "invalid_backup");
}

export function parseBackup(raw: unknown): Db {
  try {
    if (!isRecord(raw) || (raw.version !== 2 && raw.schemaVersion !== 3 && raw.version !== 3)) badBackup();
    const userRaw = raw.user;
    if (!isRecord(userRaw) || !reqString(userRaw.id) || typeof userRaw.name !== "string") badBackup();
    const user: User = {
      id: userRaw.id,
      email: typeof userRaw.email === "string" ? userRaw.email : "leo@denna-enhet",
      name: userRaw.name,
      role: "owner",
      currency: "SEK",
      timezone: "Europe/Stockholm",
      createdAt: typeof userRaw.createdAt === "string" ? userRaw.createdAt : nowIso(),
    };
    const employees = asArray(raw.employees).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.name !== "string") throw new Error("employee");
      return {
        id: row.id,
        name: row.name,
        roleTitle: nullableText(row.roleTitle),
        phone: nullableText(row.phone),
        email: nullableText(row.email),
        active: row.active !== false,
        startedOn: startDateOf(row),
        startDate: startDateOf(row),
        birthday: typeof row.birthday === "string" ? normalizeBirthday(row.birthday) : null,
        skills: typeof row.skills === "string" ? row.skills : "",
        goals: typeof row.goals === "string" ? row.goals : "",
        workAreaIds: stringList(row.workAreaIds),
        skillLevels: parseSkillLevels(row.skillLevels),
        languageLevels: parseLanguageLevels(row.languageLevels, typeof row.skills === "string" ? row.skills : ""),
        lastOneOnOneOn: typeof row.lastOneOnOneOn === "string" ? row.lastOneOnOneOn : null,
        oneOnOneIntervalDays: typeof row.oneOnOneIntervalDays === "number" && row.oneOnOneIntervalDays > 0 ? row.oneOnOneIntervalDays : 14,
        hideOnboardingWhenDone: row.hideOnboardingWhenDone === true,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
      };
    });
    const workAreas = asArray(raw.workAreas).map((row, index) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.name !== "string") throw new Error("area");
      return {
        id: row.id,
        name: row.name,
        minStaff: minStaffOf(row.minStaff, 1),
        archived: row.archived === true,
        sort: typeof row.sort === "number" ? row.sort : index,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      };
    });
    const shifts = asArray(raw.shifts).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || !reqString(row.employeeId) || typeof row.startsAt !== "string" || typeof row.endsAt !== "string") {
        throw new Error("shift");
      }
      return {
        id: row.id,
        employeeId: row.employeeId,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        workAreaId: typeof row.workAreaId === "string" ? row.workAreaId : null,
        note: nullableText(row.note),
      };
    });
    const absences = asArray(raw.absences).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || !reqString(row.employeeId) || typeof row.startsOn !== "string" || typeof row.endsOn !== "string") {
        throw new Error("absence");
      }
      if (!ABSENCE_KINDS.has(row.kind as AbsenceKind)) throw new Error("absence");
      return {
        id: row.id,
        employeeId: row.employeeId,
        kind: row.kind as AbsenceKind,
        startsOn: row.startsOn,
        endsOn: row.endsOn,
        note: nullableText(row.note),
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      };
    });
    const coaching = asArray(raw.coaching).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || !reqString(row.employeeId) || typeof row.body !== "string" || typeof row.occurredAt !== "string") {
        throw new Error("coaching");
      }
      if (!COACHING_KINDS.has(row.kind as CoachingKind)) throw new Error("coaching");
      return {
        id: row.id,
        employeeId: row.employeeId,
        kind: row.kind as CoachingKind,
        body: row.body,
        occurredAt: row.occurredAt,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      };
    });
    const followUps = asArray(raw.followUps).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.title !== "string" || typeof row.remindAt !== "string") throw new Error("follow");
      const remindAt = row.remindAt;
      if (!REPEATS.has((row.repeat ?? "none") as FollowUpRepeat)) throw new Error("follow");
      if (row.tag != null && !FOLLOW_TAGS.has(row.tag as FollowUpTag)) throw new Error("follow");
      return {
        id: row.id,
        title: row.title,
        remindAt,
        allDay: row.allDay !== false,
        employeeId: typeof row.employeeId === "string" ? row.employeeId : null,
        workAreaId: typeof row.workAreaId === "string" ? row.workAreaId : null,
        repeat: (row.repeat ?? "none") as FollowUpRepeat,
        tag: (row.tag ?? null) as FollowUpTag | null,
        caseId: caseIdOf(row.caseId),
        vip: row.vip === true,
        done: row.done === true,
        completedAt: typeof row.completedAt === "string" ? row.completedAt : null,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
      };
    });
    const tasks = asArray(raw.tasks).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.title !== "string") throw new Error("task");
      return {
        id: row.id,
        assigneeId: typeof row.assigneeId === "string" ? row.assigneeId : null,
        title: row.title,
        description: nullableText(row.description),
        status: STATUSES.has(row.status as TaskStatus) ? row.status as TaskStatus : "todo",
        priority: PRIORITIES.has(row.priority as TaskPriority) ? row.priority as TaskPriority : "normal",
        dueAt: typeof row.dueAt === "string" ? row.dueAt : null,
        allDay: row.allDay === true,
        completedAt: typeof row.completedAt === "string" ? row.completedAt : null,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
      };
    });
    const notes = asArray(raw.notes).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.body !== "string") throw new Error("note");
      if (row.tag != null && !NOTE_TAGS.has(row.tag as NoteTag)) throw new Error("note");
      return {
        id: row.id,
        employeeId: typeof row.employeeId === "string" ? row.employeeId : null,
        workAreaId: typeof row.workAreaId === "string" ? row.workAreaId : null,
        tag: (row.tag ?? null) as NoteTag | null,
        title: nullableText(row.title),
        body: row.body,
        pinned: row.pinned === true,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
      };
    });
    const templates = asArray(raw.templates).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.name !== "string" || typeof row.startTime !== "string" || typeof row.endTime !== "string") {
        throw new Error("template");
      }
      return templateOut({
        id: row.id,
        name: row.name,
        startTime: row.startTime,
        endTime: row.endTime,
        overnight: false,
        location: nullableText(row.location),
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      });
    });
    const employeeIds = new Set(employees.map((row) => row.id));
    const areaIds = new Set(workAreas.map((row) => row.id));
    const contactTrends = parseContactTrends(raw.contactTrends, areaIds);
    const trendIds = new Set(contactTrends.map((row) => row.id));
    const cleanedEmployees = employees.map((employee) => ({
      ...employee,
      workAreaIds: employee.workAreaIds.filter((id) => areaIds.has(id)),
      skillLevels: (employee.skillLevels ?? []).filter((row) => areaIds.has(row.workAreaId)),
      languageLevels: employee.languageLevels ?? [],
    }));
    return {
      version: 2,
      schemaVersion: 3,
      user,
      employees: cleanedEmployees,
      workAreas,
      shifts: shifts.filter((row) => employeeIds.has(row.employeeId) && (row.workAreaId == null || areaIds.has(row.workAreaId))),
      absences: absences.filter((row) => employeeIds.has(row.employeeId)),
      coaching: coaching.filter((row) => employeeIds.has(row.employeeId)),
      followUps: followUps.map((row) => ({
        ...row,
        employeeId: row.employeeId && employeeIds.has(row.employeeId) ? row.employeeId : null,
        workAreaId: row.workAreaId && areaIds.has(row.workAreaId) ? row.workAreaId : null,
      })),
      tasks: tasks.map((row) => ({
        ...row,
        assigneeId: row.assigneeId && employeeIds.has(row.assigneeId) ? row.assigneeId : null,
      })),
      notes: notes.map((row) => ({
        ...row,
        employeeId: row.employeeId && employeeIds.has(row.employeeId) ? row.employeeId : null,
        workAreaId: row.workAreaId && areaIds.has(row.workAreaId) ? row.workAreaId : null,
      })),
      templates,
      checklist: parseChecklist(raw.checklist),
      responseTemplates: parseResponseTemplates(raw.responseTemplates),
      coachingSessions: parseCoachingSessions(raw.coachingSessions).filter((row) => employeeIds.has(row.employeeId)),
      kpiEntries: parseKpiEntries(raw.kpiEntries).map((row) => ({
        ...row,
        employeeId: row.employeeId && employeeIds.has(row.employeeId) ? row.employeeId : null,
        workAreaId: row.workAreaId && areaIds.has(row.workAreaId) ? row.workAreaId : null,
      })),
      onboardingItems: parseOnboardingItems(raw.onboardingItems).filter((row) => employeeIds.has(row.employeeId)),
      onboardingTemplate: parseOnboardingTemplate(raw.onboardingTemplate),
      incidents: parseIncidents(raw.incidents, areaIds),
      breaks: parseBreaks(raw.breaks, employeeIds, areaIds),
      quickCaptures: parseQuickCaptures(raw.quickCaptures, {
        reminder: new Set(followUps.map((row) => row.id)),
        task: new Set(tasks.map((row) => row.id)),
        note: new Set(notes.map((row) => row.id)),
      }),
      teamPulses: parseTeamPulses(raw.teamPulses),
      contactTrends,
      contactTrendCounts: parseContactTrendCounts(raw.contactTrendCounts).filter((row) => trendIds.has(row.trendId)),
      escalationContacts: parseEscalationContacts(raw.escalationContacts),
    };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    badBackup();
  }
}

function asArray(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw new Error("array");
  return v;
}

function asArrayOrEmpty(v: unknown): unknown[] {
  if (v == null) return [];
  return asArray(v);
}

function parseRubric(raw: unknown): CoachingRubric | null {
  if (raw == null) return null;
  if (!isRecord(raw)) throw new Error("rubric");
  const rubric: CoachingRubric = {};
  for (const key of ["greeting", "resolution", "documentation"] as const) {
    const value = raw[key];
    if (value == null) continue;
    if (!RUBRIC_SCORES.has(value as RubricScore)) throw new Error("rubric");
    rubric[key] = value as RubricScore;
  }
  return Object.keys(rubric).length ? rubric : null;
}

function parseCoachingSessions(raw: unknown): CoachingSession[] {
  return asArrayOrEmpty(raw).map((row) => {
    if (!isRecord(row) || !reqString(row.id) || !reqString(row.employeeId) || typeof row.date !== "string" || typeof row.notes !== "string") {
      throw new Error("session");
    }
    if (!SESSION_KINDS.has(row.kind as CoachingSessionKind)) throw new Error("session");
    if (!DATE_ONLY.test(row.date)) throw new Error("session");
    const score = row.score == null ? null : row.score;
    if (score != null && (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5)) throw new Error("session");
    return {
      id: row.id,
      employeeId: row.employeeId,
      date: row.date,
      kind: row.kind as CoachingSessionKind,
      caseId: caseIdOf(row.caseId),
      score: score as number | null,
      rubric: parseRubric(row.rubric),
      notes: row.notes,
      actionItems: nullableText(row.actionItems),
      followUpReminderId: typeof row.followUpReminderId === "string" ? row.followUpReminderId : null,
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    };
  });
}

function optionalNumber(v: unknown, min: number, max: number): number | null {
  if (v == null || v === "") return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new Error("number");
  return v;
}

function parseKpiEntries(raw: unknown): KpiEntry[] {
  return asArrayOrEmpty(raw).map((row) => {
    if (!isRecord(row) || !reqString(row.id) || typeof row.date !== "string" || !DATE_ONLY.test(row.date)) throw new Error("kpi");
    return {
      id: row.id,
      date: row.date,
      employeeId: typeof row.employeeId === "string" ? row.employeeId : null,
      workAreaId: typeof row.workAreaId === "string" ? row.workAreaId : null,
      csat: optionalNumber(row.csat, 0, 100),
      fcr: optionalNumber(row.fcr, 0, 100),
      ahtSeconds: optionalNumber(row.ahtSeconds, 0, 24 * 60 * 60),
      volume: row.volume == null ? null : optionalNumber(row.volume, 0, 1_000_000),
      notes: nullableText(row.notes),
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    };
  });
}

function parseOnboardingItems(raw: unknown): OnboardingItem[] {
  return asArrayOrEmpty(raw).map((row, index) => {
    if (!isRecord(row) || !reqString(row.id) || !reqString(row.employeeId) || typeof row.label !== "string") throw new Error("onboarding");
    return {
      id: row.id,
      employeeId: row.employeeId,
      label: row.label,
      category: nullableText(row.category),
      dueDayOffset: typeof row.dueDayOffset === "number" && Number.isInteger(row.dueDayOffset) ? row.dueDayOffset : null,
      done: row.done === true,
      doneAt: typeof row.doneAt === "string" ? row.doneAt : null,
      sortOrder: typeof row.sortOrder === "number" ? row.sortOrder : index,
    };
  });
}

function parseOnboardingTemplate(raw: unknown): OnboardingTemplateItem[] {
  if (raw == null) return cloneOnboardingTemplate(DEFAULT_ONBOARDING_TEMPLATE);
  return asArray(raw).map((row, index) => {
    if (!isRecord(row) || typeof row.label !== "string" || !row.label.trim()) throw new Error("template");
    return {
      label: row.label.trim(),
      category: nullableText(row.category),
      dueDayOffset: typeof row.dueDayOffset === "number" && Number.isInteger(row.dueDayOffset) ? row.dueDayOffset : null,
      sortOrder: typeof row.sortOrder === "number" ? row.sortOrder : index,
    };
  });
}

function parseSkillLevels(raw: unknown): SkillLevel[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error("skillLevels");
  const out: SkillLevel[] = [];
  for (const row of raw) {
    if (!isRecord(row) || typeof row.workAreaId !== "string" || !isSkillLevelValue(row.level)) continue;
    if (!out.some((item) => item.workAreaId === row.workAreaId)) out.push({ workAreaId: row.workAreaId, level: row.level });
  }
  return out;
}

function parseLanguageLevels(raw: unknown, skills: string): LanguageLevel[] {
  if (raw == null) return migrateLanguagesFromSkills(skills).languageLevels;
  if (!Array.isArray(raw)) throw new Error("languageLevels");
  const out: LanguageLevel[] = [];
  for (const row of raw) {
    if (!isRecord(row) || typeof row.language !== "string" || !isSkillLevelValue(row.level)) continue;
    const language = normalizeLanguageName(row.language);
    if (!language) continue;
    if (!out.some((item) => item.language.toLocaleLowerCase("sv-SE") === language.toLocaleLowerCase("sv-SE"))) {
      out.push({ language, level: row.level });
    }
  }
  return out;
}

function parseIncidents(raw: unknown, areaIds: Set<string>): Incident[] {
  return asArrayOrEmpty(raw).flatMap((row) => {
    if (!isRecord(row) || !reqString(row.id) || typeof row.title !== "string" || typeof row.startedAt !== "string") return [];
    const workAreaIds = Array.isArray(row.workAreaIds)
      ? row.workAreaIds.filter((id): id is string => typeof id === "string" && areaIds.has(id))
      : [];
    return [{
      id: row.id,
      title: row.title,
      startedAt: row.startedAt,
      resolvedAt: typeof row.resolvedAt === "string" ? row.resolvedAt : null,
      workAreaIds,
      workaround: typeof row.workaround === "string" ? row.workaround : "",
      ticketId: caseIdOf(row.ticketId),
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    }];
  });
}

function parseBreaks(raw: unknown, employeeIds: Set<string>, areaIds: Set<string>): BreakSlot[] {
  return asArrayOrEmpty(raw).flatMap((row) => {
    if (!isRecord(row) || !reqString(row.id) || !reqString(row.employeeId) || typeof row.date !== "string") return [];
    if (!employeeIds.has(row.employeeId) || !DATE_ONLY.test(row.date) || !BREAK_KINDS.has(row.kind as BreakKind)) return [];
    if (typeof row.startsAt !== "string" || typeof row.endsAt !== "string") return [];
    const workAreaId = typeof row.workAreaId === "string" && areaIds.has(row.workAreaId) ? row.workAreaId : null;
    return [{
      id: row.id,
      employeeId: row.employeeId,
      date: row.date,
      kind: row.kind as BreakKind,
      startsAt: row.startsAt.slice(0, 5),
      endsAt: row.endsAt.slice(0, 5),
      workAreaId,
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    }];
  });
}

function parseQuickCaptures(
  raw: unknown,
  targets: { reminder: Set<string>; task: Set<string>; note: Set<string> },
): QuickCapture[] {
  return asArrayOrEmpty(raw).flatMap((row) => {
    if (!isRecord(row) || !reqString(row.id) || typeof row.text !== "string" || !row.text.trim()) return [];
    const status = CAPTURE_STATUSES.has(row.status as QuickCaptureStatus) ? row.status as QuickCaptureStatus : "inbox";
    let convertedTo: QuickCapture["convertedTo"] = null;
    if (isRecord(row.convertedTo) && CAPTURE_TARGETS.has(row.convertedTo.type as QuickCaptureTarget) && typeof row.convertedTo.id === "string") {
      const type = row.convertedTo.type as QuickCaptureTarget;
      if (targets[type].has(row.convertedTo.id)) convertedTo = { type, id: row.convertedTo.id };
    }
    return [{
      id: row.id,
      text: row.text.trim(),
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      status: status === "converted" && !convertedTo ? "inbox" : status,
      convertedTo,
    }];
  });
}

function parseTeamPulses(raw: unknown): TeamPulse[] {
  const latest = new Map<string, TeamPulse>();
  for (const row of asArrayOrEmpty(raw)) {
    if (!isRecord(row) || !reqString(row.id) || typeof row.date !== "string" || !DATE_ONLY.test(row.date) || !isTeamPulseMood(row.mood)) continue;
    const pulse: TeamPulse = {
      id: row.id,
      date: row.date,
      mood: row.mood,
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    };
    if (typeof row.note === "string" && row.note.trim()) pulse.note = row.note.trim();
    const prev = latest.get(pulse.date);
    if (!prev || pulse.updatedAt > prev.updatedAt || (pulse.updatedAt === prev.updatedAt && pulse.id > prev.id)) {
      latest.set(pulse.date, pulse);
    }
  }
  return [...latest.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

function parseContactTrends(raw: unknown, areaIds: Set<string>): ContactTrend[] {
  return asArrayOrEmpty(raw).flatMap((row, index) => {
    if (!isRecord(row) || !reqString(row.id) || typeof row.label !== "string" || !row.label.trim()) return [];
    const workAreaId = typeof row.workAreaId === "string" && areaIds.has(row.workAreaId) ? row.workAreaId : null;
    return [{
      id: row.id,
      label: row.label.trim(),
      workAreaId,
      archived: row.archived === true,
      sortOrder: typeof row.sortOrder === "number" ? row.sortOrder : index,
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    }];
  });
}

function parseContactTrendCounts(raw: unknown): ContactTrendCount[] {
  const merged = new Map<string, ContactTrendCount>();
  for (const row of asArrayOrEmpty(raw)) {
    if (!isRecord(row) || typeof row.trendId !== "string" || typeof row.weekStart !== "string" || !DATE_ONLY.test(row.weekStart)) continue;
    const count = typeof row.count === "number" && Number.isFinite(row.count) ? Math.max(0, Math.floor(row.count)) : 0;
    merged.set(`${row.trendId}:${row.weekStart}`, { trendId: row.trendId, weekStart: row.weekStart, count });
  }
  return [...merged.values()];
}

function parseEscalationContacts(raw: unknown): EscalationContact[] {
  return asArrayOrEmpty(raw).flatMap((row, index) => {
    if (!isRecord(row) || !reqString(row.id) || typeof row.name !== "string" || !row.name.trim()) return [];
    if (typeof row.contact !== "string" || !row.contact.trim()) return [];
    const notes = typeof row.notes === "string" && row.notes.trim() ? row.notes.trim() : undefined;
    return [{
      id: row.id,
      name: row.name.trim(),
      area: typeof row.area === "string" && row.area.trim() ? row.area.trim() : "Teknik",
      contact: row.contact.trim(),
      ...(notes ? { notes } : {}),
      sortOrder: typeof row.sortOrder === "number" ? row.sortOrder : index,
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    }];
  });
}

function parseResponseTemplates(raw: unknown): ResponseTemplate[] {
  if (raw == null) return [];
  return asArray(raw).map((row, index) => {
    if (!isRecord(row) || !reqString(row.id) || typeof row.title !== "string" || typeof row.body !== "string") throw new Error("template");
    return {
      id: row.id,
      title: row.title,
      category: typeof row.category === "string" && row.category.trim() ? row.category.trim() : "allmänt",
      body: row.body,
      usageCount: typeof row.usageCount === "number" && row.usageCount >= 0 ? row.usageCount : 0,
      lastUsedAt: typeof row.lastUsedAt === "string" ? row.lastUsedAt : null,
      sortOrder: typeof row.sortOrder === "number" ? row.sortOrder : index,
      createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
    };
  });
}

function seedResponseTemplates(stamp: string): ResponseTemplate[] {
  return DEFAULT_RESPONSE_TEMPLATES.map((tpl, sortOrder) => ({
    id: id(),
    title: tpl.title,
    category: tpl.category,
    body: tpl.body,
    usageCount: 0,
    lastUsedAt: null,
    sortOrder,
    createdAt: stamp,
    updatedAt: stamp,
  }));
}

function sortResponseTemplates(rows: ResponseTemplate[]): ResponseTemplate[] {
  return rows.slice().sort((a, b) => a.sortOrder - b.sortOrder || cmp(a.title.toLocaleLowerCase("sv"), b.title.toLocaleLowerCase("sv")) || cmp(a.id, b.id));
}

function presentEmployee(employee: StoredEmployee, today = stockholmToday()): Employee {
  return {
    ...employee,
    skillLevels: employee.skillLevels ?? [],
    languageLevels: employee.languageLevels ?? [],
    ...oneOnOneView(employee.lastOneOnOneOn, employee.oneOnOneIntervalDays, today),
  };
}

export function createLocalApi(storage?: KeyValueStorage): {
  api: LeoApi;
  exportBackup: () => Promise<string>;
  importBackup: (text: string) => Promise<void>;
} {
  function kv(): KeyValueStorage {
    if (storage) return storage;
    const ls = globalThis.localStorage;
    if (!ls) throw new ApiError("Den här webbläsaren kan inte spara data på enheten.", 500, "storage");
    return ls;
  }

  function write(db: Db) {
    try {
      kv().setItem(LOCAL_STORAGE_KEY, JSON.stringify(db));
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError("Kunde inte spara på enheten. Lagringen kan vara full.", 507, "storage");
    }
  }

  function seed(): Db {
    const stamp = nowIso();
    return {
      version: 2,
      schemaVersion: 3,
      user: {
        id: id(),
        email: "leo@denna-enhet",
        name: "Leo",
        role: "owner",
        currency: "SEK",
        timezone: "Europe/Stockholm",
        createdAt: stamp,
      },
      employees: [],
      workAreas: SEEDED_AREAS.map((name, sort) => ({ id: id(), name, minStaff: 1, archived: false, sort, createdAt: stamp })),
      shifts: [],
      absences: [],
      coaching: [],
      followUps: [],
      tasks: [],
      notes: [],
      templates: DEFAULT_TEMPLATES.map((tpl) => templateOut({
        id: id(),
        name: tpl.name,
        startTime: normTime(tpl.startTime, "startTime"),
        endTime: normTime(tpl.endTime, "endTime"),
        overnight: false,
        location: null,
        createdAt: stamp,
      })),
      checklist: emptyChecklist(),
      responseTemplates: seedResponseTemplates(stamp),
      coachingSessions: [],
      kpiEntries: [],
      onboardingItems: [],
      onboardingTemplate: cloneOnboardingTemplate(DEFAULT_ONBOARDING_TEMPLATE),
      incidents: [],
      breaks: [],
      quickCaptures: [],
      teamPulses: [],
      contactTrends: [],
      contactTrendCounts: [],
      escalationContacts: [],
    };
  }

  function read(): Db {
    const text = kv().getItem(LOCAL_STORAGE_KEY);
    if (text == null) {
      const db = seed();
      write(db);
      return db;
    }
    try {
      return parseBackup(JSON.parse(text) as unknown);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError("Kunde inte läsa datan på enheten.", 500, "storage_corrupt");
    }
  }

  let chain: Promise<unknown> = Promise.resolve();
  function exclusive<T>(fn: () => T): Promise<T> {
    const run = chain.then(() => fn());
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  function requireEmployee(db: Db, employeeId: string | null | undefined, field = "employeeId") {
    if (!employeeId) return;
    if (!db.employees.some((employee) => employee.id === employeeId)) invalid("Okänd agent", { [field]: "Agenten hittades inte" });
  }

  function requireArea(db: Db, areaId: string | null | undefined, field = "workAreaId") {
    if (!areaId) return;
    if (!db.workAreas.some((area) => area.id === areaId)) invalid("Okänt arbetsområde", { [field]: "Arbetsområdet hittades inte" });
  }

  function requireAreas(db: Db, ids: string[]) {
    for (const areaId of ids) requireArea(db, areaId, "workAreaIds");
  }

  function cleanEmail(v: string | null | undefined): string | null | undefined {
    if (v === undefined) return undefined;
    if (v === null || v.trim() === "") return null;
    const email = v.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("Ogiltig e-postadress", { email: "Ogiltig e-postadress" });
    return email;
  }

  function assertNoOverlap(db: Db, employeeId: string, startsAt: string, endsAt: string, excludeId?: string) {
    const start = new Date(startsAt).getTime();
    const end = new Date(endsAt).getTime();
    if (!(end > start)) invalid("Sluttid måste vara efter starttid", { endsAt: "Sluttid måste vara efter starttid" }, "shift_times");
    const hit = db.shifts.some((shift) => shift.employeeId === employeeId && shift.id !== excludeId
      && new Date(shift.startsAt).getTime() < end && new Date(shift.endsAt).getTime() > start);
    if (hit) conflict("Skiftet överlappar ett annat skift för agenten", "shift_overlap");
  }

  function resolveDue(body: { dueAt?: string | null; allDay?: boolean }, existing?: { dueAt: string | null; allDay: boolean }): { dueAt?: string | null; allDay?: boolean } {
    if (body.dueAt === undefined && body.allDay === undefined) return {};
    const allDay = body.allDay ?? existing?.allDay ?? false;
    const dueAt = body.dueAt === undefined ? existing?.dueAt ?? null : body.dueAt;
    if (dueAt == null) return { dueAt: null, allDay };
    if (allDay || dueAt.length === 10) {
      const date = dueAt.length === 10 ? assertDateOnly(dueAt, "dueAt") : localDate(new Date(instantIso(dueAt, "dueAt")));
      return { dueAt: midnightIso(date), allDay };
    }
    return { dueAt: instantIso(dueAt, "dueAt"), allDay: false };
  }

  function sortEmployees(rows: Employee[]): Employee[] {
    return rows.slice().sort((a, b) => cmp(a.name.toLocaleLowerCase("sv"), b.name.toLocaleLowerCase("sv")) || cmp(a.id, b.id));
  }

  function sortTasks(rows: Task[]): Task[] {
    return rows.slice().sort((a, b) => {
      if (a.dueAt == null && b.dueAt != null) return 1;
      if (a.dueAt != null && b.dueAt == null) return -1;
      if (a.dueAt && b.dueAt && a.dueAt !== b.dueAt) return cmp(a.dueAt, b.dueAt);
      return cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id);
    });
  }

  function sortNotes(rows: Note[]): Note[] {
    return rows.slice().sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return cmp(b.updatedAt, a.updatedAt) || cmp(b.id, a.id);
    });
  }

  function noteMatches(note: Note, query?: NoteQuery): boolean {
    if (!query) return true;
    if (query.employeeId && note.employeeId !== query.employeeId) return false;
    if (query.workAreaId && note.workAreaId !== query.workAreaId) return false;
    if (query.tag && note.tag !== query.tag) return false;
    if (query.q) {
      const hay = `${note.title ?? ""} ${note.body}`.toLocaleLowerCase("sv");
      if (!hay.includes(query.q.trim().toLocaleLowerCase("sv"))) return false;
    }
    return true;
  }

  function bumpOneOnOne(db: Db, employeeId: string | null | undefined) {
    if (!employeeId) return;
    const employee = db.employees.find((row) => row.id === employeeId);
    if (!employee) return;
    const next = bumpedOneOnOne(employee.lastOneOnOneOn, stockholmToday());
    if (next !== employee.lastOneOnOneOn) {
      employee.lastOneOnOneOn = next;
      employee.updatedAt = nowIso();
    }
  }

  function finishFollowUp(db: Db, row: FollowUp, stamp = nowIso()): FollowUp | null {
    if (row.done) return null;
    row.done = true;
    row.completedAt = stamp;
    row.updatedAt = stamp;
    if (row.tag === "one_on_one") bumpOneOnOne(db, row.employeeId);
    const upcoming = nextRemindAt(row);
    if (!upcoming) return null;
    const next: FollowUp = {
      ...row,
      id: id(),
      remindAt: upcoming.remindAt,
      allDay: upcoming.allDay,
      done: false,
      completedAt: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    db.followUps.push(next);
    return next;
  }

  function detail(db: Db, employee: StoredEmployee) {
    const now = Date.now();
    const full = presentEmployee(employee);
    return {
      ...full,
      upcomingShifts: db.shifts
        .filter((shift) => shift.employeeId === employee.id && new Date(shift.endsAt).getTime() > now)
        .sort((a, b) => cmp(a.startsAt, b.startsAt) || cmp(a.id, b.id))
        .slice(0, 50),
      openTasks: sortTasks(db.tasks.filter((task) => task.assigneeId === employee.id && task.status !== "done")).slice(0, 100),
      latestNotes: sortNotes(db.notes.filter((note) => note.employeeId === employee.id)).slice(0, 20),
      coaching: db.coaching
        .filter((row) => row.employeeId === employee.id)
        .sort((a, b) => cmp(b.occurredAt, a.occurredAt) || cmp(b.id, a.id))
        .slice(0, 50),
      coachingSessions: db.coachingSessions
        .filter((row) => row.employeeId === employee.id)
        .sort((a, b) => cmp(b.date, a.date) || cmp(b.createdAt, a.createdAt) || cmp(b.id, a.id)),
      kpiEntries: db.kpiEntries
        .filter((row) => row.employeeId === employee.id)
        .sort((a, b) => cmp(b.date, a.date) || cmp(b.createdAt, a.createdAt) || cmp(b.id, a.id)),
      onboardingItems: sortOnboardingItems(db.onboardingItems.filter((row) => row.employeeId === employee.id)),
      absences: db.absences
        .filter((row) => row.employeeId === employee.id)
        .sort((a, b) => cmp(b.startsOn, a.startsOn) || cmp(b.id, a.id))
        .slice(0, 30),
      openFollowUps: db.followUps
        .filter((row) => row.employeeId === employee.id && !row.done)
        .sort((a, b) => cmp(a.remindAt, b.remindAt) || cmp(a.id, b.id))
        .slice(0, 20),
    };
  }

  function insertIncident(db: Db, body: IncidentWrite, stamp = nowIso()): Incident {
    const title = body.title?.trim() ?? "";
    if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
    const workAreaIds = body.workAreaIds ?? [];
    requireAreas(db, workAreaIds);
    const startedAt = body.startedAt ? (body.startedAt.length === 10 ? midnightIso(body.startedAt) : instantIso(body.startedAt, "startedAt")) : stamp;
    const row: Incident = {
      id: id(),
      title,
      startedAt,
      resolvedAt: body.resolvedAt ? instantIso(body.resolvedAt, "resolvedAt") : null,
      workAreaIds,
      workaround: body.workaround?.trim() ?? "",
      ticketId: readCaseId(body.ticketId),
      createdAt: stamp,
      updatedAt: stamp,
    };
    db.incidents.push(row);
    return row;
  }

  function applyIncident(db: Db, row: Incident, body: IncidentWrite) {
    if (body.title !== undefined) {
      const title = body.title.trim();
      if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
      row.title = title;
    }
    if (body.startedAt !== undefined) {
      row.startedAt = body.startedAt.length === 10 ? midnightIso(body.startedAt) : instantIso(body.startedAt, "startedAt");
    }
    if (body.resolvedAt !== undefined) row.resolvedAt = body.resolvedAt ? instantIso(body.resolvedAt, "resolvedAt") : null;
    if (body.workAreaIds !== undefined) {
      requireAreas(db, body.workAreaIds);
      row.workAreaIds = body.workAreaIds;
    }
    if (body.workaround !== undefined) row.workaround = body.workaround.trim();
    if (body.ticketId !== undefined) row.ticketId = readCaseId(body.ticketId);
    row.updatedAt = nowIso();
  }

  function insertBreak(db: Db, body: BreakWrite, stamp = nowIso()): BreakSlot {
    if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
    requireEmployee(db, body.employeeId);
    if (!body.kind || !BREAK_KINDS.has(body.kind)) invalid("Välj rast eller lunch", { kind: "Obligatoriskt" });
    const date = assertDateOnly(body.date ?? stockholmToday(), "date");
    if (!body.startsAt || !body.endsAt) invalid("Ange start och slut", { startsAt: "Obligatoriskt" });
    const startsAt = hmClock(body.startsAt, "startsAt");
    const endsAt = hmClock(body.endsAt, "endsAt");
    if (endsAt <= startsAt) invalid("Sluttid måste vara efter starttid", { endsAt: "Sluttid måste vara efter starttid" });
    if (body.workAreaId !== undefined) requireArea(db, body.workAreaId);
    const row: BreakSlot = {
      id: id(),
      employeeId: body.employeeId,
      date,
      kind: body.kind,
      startsAt,
      endsAt,
      workAreaId: body.workAreaId ?? null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    db.breaks.push(row);
    return row;
  }

  function applyBreak(db: Db, row: BreakSlot, body: BreakWrite) {
    if (body.employeeId !== undefined) {
      if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
      requireEmployee(db, body.employeeId);
      row.employeeId = body.employeeId;
    }
    if (body.date !== undefined) row.date = assertDateOnly(body.date, "date");
    if (body.kind !== undefined) {
      if (!BREAK_KINDS.has(body.kind)) invalid("Välj rast eller lunch", { kind: "Ogiltig typ" });
      row.kind = body.kind;
    }
    if (body.startsAt !== undefined) row.startsAt = hmClock(body.startsAt, "startsAt");
    if (body.endsAt !== undefined) row.endsAt = hmClock(body.endsAt, "endsAt");
    if (row.endsAt <= row.startsAt) invalid("Sluttid måste vara efter starttid", { endsAt: "Sluttid måste vara efter starttid" });
    if (body.workAreaId !== undefined) {
      requireArea(db, body.workAreaId);
      row.workAreaId = body.workAreaId;
    }
    row.updatedAt = nowIso();
  }

  function insertFollowUp(db: Db, body: FollowUpWrite, stamp = nowIso()): FollowUp {
    const title = body.title?.trim() ?? "";
    if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
    requireEmployee(db, body.employeeId);
    requireArea(db, body.workAreaId);
    if (body.repeat !== undefined && !REPEATS.has(body.repeat)) invalid("Ogiltig upprepning", { repeat: "Ogiltig upprepning" });
    if (body.tag && !FOLLOW_TAGS.has(body.tag)) invalid("Ogiltig tagg", { tag: "Ogiltig tagg" });
    const allDay = body.allDay ?? (body.remindAt == null || body.remindAt.length === 10);
    const due = resolveDue({ dueAt: body.remindAt ?? stockholmToday(), allDay });
    const row: FollowUp = {
      id: id(),
      title,
      remindAt: due.dueAt ?? midnightIso(stockholmToday()),
      allDay: due.allDay ?? true,
      employeeId: body.employeeId ?? null,
      workAreaId: body.workAreaId ?? null,
      repeat: body.repeat ?? "none",
      tag: body.tag ?? null,
      caseId: readCaseId(body.caseId),
      vip: body.vip === true,
      done: false,
      completedAt: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    db.followUps.push(row);
    return row;
  }

  function dueOffsetOf(v: number | null | undefined): number | null {
    if (v == null) return null;
    if (!Number.isInteger(v) || v < 0 || v > 3650) invalid("Ogiltigt dagnummer", { dueDayOffset: "Ogiltigt dagnummer" });
    return v;
  }

  function scoreOf(v: number | null | undefined): number | null {
    if (v == null) return null;
    if (!Number.isInteger(v) || v < 1 || v > 5) invalid("QA-poäng måste vara 1–5", { score: "Ogiltig poäng" });
    return v;
  }

  function percentOf(v: number | null | undefined, field: string): number | null {
    if (v == null) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) invalid("Ange ett värde mellan 0 och 100", { [field]: "Ogiltigt tal" });
    return v;
  }

  function ahtOf(v: number | null | undefined): number | null {
    if (v == null) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 24 * 60 * 60) invalid("Ogiltig AHT", { ahtSeconds: "Ogiltig AHT" });
    return Math.round(v);
  }

  function volumeOf(v: number | null | undefined): number | null {
    if (v == null) return null;
    if (!Number.isInteger(v) || v < 0) invalid("Ärenden måste vara ett heltal", { volume: "Ogiltigt tal" });
    return v;
  }

  function insertCoachingSession(db: Db, body: CoachingSessionWrite, stamp = nowIso()): CoachingSession {
    if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
    requireEmployee(db, body.employeeId);
    if (!body.kind || !SESSION_KINDS.has(body.kind)) invalid("Välj typ", { kind: "Ogiltig typ" });
    const notes = body.notes?.trim() ?? "";
    if (!notes) invalid("Skriv en anteckning", { notes: "Obligatoriskt" });
    const session: CoachingSession = {
      id: id(),
      employeeId: body.employeeId,
      date: assertDateOnly(body.date ?? stockholmToday(), "date"),
      kind: body.kind,
      caseId: readCaseId(body.caseId),
      score: scoreOf(body.score),
      rubric: normalizeRubric(body.rubric),
      notes,
      actionItems: body.actionItems?.trim() || null,
      followUpReminderId: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    db.coachingSessions.push(session);
    if (session.kind === "coaching") bumpOneOnOne(db, session.employeeId);
    return session;
  }

  function applyCoachingSession(db: Db, session: CoachingSession, body: CoachingSessionWrite) {
    if (body.employeeId !== undefined) {
      requireEmployee(db, body.employeeId);
      if (body.employeeId) session.employeeId = body.employeeId;
    }
    if (body.kind !== undefined) {
      if (!SESSION_KINDS.has(body.kind)) invalid("Välj typ", { kind: "Ogiltig typ" });
      session.kind = body.kind;
    }
    if (body.date !== undefined) session.date = assertDateOnly(body.date, "date");
    if (body.caseId !== undefined) session.caseId = readCaseId(body.caseId);
    if (body.score !== undefined) session.score = scoreOf(body.score);
    if (body.rubric !== undefined) session.rubric = normalizeRubric(body.rubric);
    if (body.notes !== undefined) {
      const notes = body.notes.trim();
      if (!notes) invalid("Skriv en anteckning", { notes: "Obligatoriskt" });
      session.notes = notes;
    }
    if (body.actionItems !== undefined) session.actionItems = body.actionItems?.trim() || null;
    if (session.kind === "coaching") bumpOneOnOne(db, session.employeeId);
    session.updatedAt = nowIso();
  }

  function attachCoachingFollowUp(db: Db, session: CoachingSession): FollowUp {
    if (session.followUpReminderId) {
      const existing = db.followUps.find((row) => row.id === session.followUpReminderId);
      if (existing) return existing;
    }
    if (!session.actionItems?.trim()) invalid("Skriv åtgärder för att skapa en uppföljning", { actionItems: "Obligatoriskt" });
    const followUp = insertFollowUp(db, {
      title: coachingFollowUpTitle(session),
      remindAt: stockholmToday(),
      allDay: true,
      employeeId: session.employeeId,
      caseId: session.caseId,
      tag: "callback",
    });
    session.followUpReminderId = followUp.id;
    session.updatedAt = nowIso();
    return followUp;
  }

  function insertKpiEntry(db: Db, body: KpiEntryWrite, stamp = nowIso()): KpiEntry {
    requireEmployee(db, body.employeeId);
    requireArea(db, body.workAreaId);
    const row: KpiEntry = {
      id: id(),
      date: assertDateOnly(body.date ?? stockholmToday(), "date"),
      employeeId: body.employeeId ?? null,
      workAreaId: body.workAreaId ?? null,
      csat: percentOf(body.csat, "csat"),
      fcr: percentOf(body.fcr, "fcr"),
      ahtSeconds: ahtOf(body.ahtSeconds),
      volume: volumeOf(body.volume),
      notes: body.notes?.trim() || null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    if (row.csat == null && row.fcr == null && row.ahtSeconds == null) {
      invalid("Ange minst ett KPI-värde", { csat: "Obligatoriskt" });
    }
    db.kpiEntries.push(row);
    return row;
  }

  function applyKpiEntry(db: Db, row: KpiEntry, body: KpiEntryWrite) {
    if (body.date !== undefined) row.date = assertDateOnly(body.date, "date");
    if (body.employeeId !== undefined) {
      requireEmployee(db, body.employeeId);
      row.employeeId = body.employeeId;
    }
    if (body.workAreaId !== undefined) {
      requireArea(db, body.workAreaId);
      row.workAreaId = body.workAreaId;
    }
    if (body.csat !== undefined) row.csat = percentOf(body.csat, "csat");
    if (body.fcr !== undefined) row.fcr = percentOf(body.fcr, "fcr");
    if (body.ahtSeconds !== undefined) row.ahtSeconds = ahtOf(body.ahtSeconds);
    if (body.volume !== undefined) row.volume = volumeOf(body.volume);
    if (body.notes !== undefined) row.notes = body.notes?.trim() || null;
    if (row.csat == null && row.fcr == null && row.ahtSeconds == null) {
      invalid("Ange minst ett KPI-värde", { csat: "Obligatoriskt" });
    }
    row.updatedAt = nowIso();
  }

  const api: LeoApi = {
    me: () => exclusive(() => ({ user: read().user })),
    login: () => exclusive(() => ({ user: read().user })),
    logout: () => exclusive(() => undefined),
    logoutAll: () => exclusive(() => undefined),

    today: (date) => exclusive(() => {
      const db = read();
      const day = date ? assertDateOnly(date, "date") : stockholmToday();
      const employees = db.employees.map((employee) => presentEmployee(employee, day));
      const tasks = tasksForDate(db.tasks, day);
      return {
        date: day,
        followUps: followUpsForToday(db.followUps, day),
        areas: buildCoverage(db.workAreas, db.shifts, db.absences, employees, day),
        absences: absencesOn(db.absences, day),
        tasksDue: tasks.due,
        overdueTasks: tasks.overdue,
        shifts: db.shifts.filter((shift) => shiftCoversDate(shift, day)).sort((a, b) => cmp(a.startsAt, b.startsAt)),
      };
    }),

    handover: (date) => exclusive(() => {
      const db = read();
      const day = date ? assertDateOnly(date, "date") : stockholmToday();
      return handoverSummary({
        date: day,
        employees: db.employees.map((employee) => presentEmployee(employee, day)),
        shifts: db.shifts,
        workAreas: db.workAreas,
        absences: db.absences,
        followUps: db.followUps,
        incidents: db.incidents,
      });
    }),

    tasks: () => exclusive(() => sortTasks(read().tasks)),
    createTask: (body) => exclusive(() => {
      const db = read();
      const title = body.title?.trim() ?? "";
      if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
      if (body.priority !== undefined && !PRIORITIES.has(body.priority)) invalid("Ogiltig prioritet", { priority: "Ogiltig prioritet" });
      requireEmployee(db, body.assigneeId, "assigneeId");
      const due = resolveDue(body);
      const stamp = nowIso();
      const task: Task = {
        id: id(),
        assigneeId: body.assigneeId ?? null,
        title,
        description: body.description ?? null,
        status: "todo",
        priority: body.priority ?? "normal",
        dueAt: due.dueAt ?? null,
        allDay: due.allDay ?? false,
        completedAt: null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.tasks.push(task);
      write(db);
      return task;
    }),
    patchTask: (taskId, body) => exclusive(() => {
      const db = read();
      const existing = db.tasks.find((task) => task.id === taskId);
      if (!existing) missing("Uppgiften");
      if (body.assigneeId !== undefined) requireEmployee(db, body.assigneeId, "assigneeId");
      if (body.title !== undefined) {
        const title = body.title.trim();
        if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
        existing.title = title;
      }
      if (body.description !== undefined) existing.description = body.description;
      if (body.priority !== undefined) {
        if (!PRIORITIES.has(body.priority)) invalid("Ogiltig prioritet", { priority: "Ogiltig prioritet" });
        existing.priority = body.priority;
      }
      const due = resolveDue(body, existing);
      if (due.dueAt !== undefined) existing.dueAt = due.dueAt;
      if (due.allDay !== undefined) existing.allDay = due.allDay;
      if (body.assigneeId !== undefined) existing.assigneeId = body.assigneeId;
      if (body.status !== undefined) {
        if (!STATUSES.has(body.status)) invalid("Ogiltig status", { status: "Ogiltig status" });
        const wasDone = existing.status === "done";
        existing.status = body.status;
        if (body.status === "done") existing.completedAt = wasDone ? existing.completedAt : nowIso();
        else existing.completedAt = null;
      }
      existing.updatedAt = nowIso();
      write(db);
      return existing;
    }),
    deleteTask: (taskId) => exclusive(() => {
      const db = read();
      const before = db.tasks.length;
      db.tasks = db.tasks.filter((task) => task.id !== taskId);
      if (db.tasks.length === before) missing("Uppgiften");
      write(db);
    }),

    employees: (query) => exclusive(() => {
      const db = read();
      const rows = db.employees.filter((employee) => {
        if (query?.active === "true") return employee.active;
        if (query?.active === "false") return !employee.active;
        return true;
      }).map((employee) => presentEmployee(employee));
      return sortEmployees(rows);
    }),
    employee: (employeeId) => exclusive(() => {
      const db = read();
      const employee = db.employees.find((row) => row.id === employeeId);
      if (!employee) missing("Agenten");
      return detail(db, employee);
    }),
    createEmployee: (body) => exclusive(() => {
      const db = read();
      const name = body.name?.trim() ?? "";
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      const areas = body.workAreaIds ?? [];
      requireAreas(db, areas);
      const stamp = nowIso();
      const employee: StoredEmployee = {
        id: id(),
        name,
        roleTitle: body.roleTitle?.trim() || null,
        phone: body.phone?.trim() || null,
        email: cleanEmail(body.email) ?? null,
        active: true,
        startedOn: startFromWrite(body),
        startDate: startFromWrite(body),
        birthday: body.birthday !== undefined ? birthdayOf(body.birthday) : null,
        skills: body.skills?.trim() ?? "",
        goals: body.goals?.trim() ?? "",
        workAreaIds: areas,
        skillLevels: body.skillLevels ? parseSkillLevels(body.skillLevels) : [],
        languageLevels: body.languageLevels ? parseLanguageLevels(body.languageLevels, "") : migrateLanguagesFromSkills(body.skills?.trim() ?? "").languageLevels,
        lastOneOnOneOn: null,
        oneOnOneIntervalDays: 14,
        hideOnboardingWhenDone: false,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.employees.push(employee);
      db.onboardingItems.push(...seedOnboardingItems(employee.id, db.onboardingTemplate, id));
      write(db);
      return presentEmployee(employee);
    }),
    patchEmployee: (employeeId, body) => exclusive(() => {
      const db = read();
      const employee = db.employees.find((row) => row.id === employeeId);
      if (!employee) missing("Agenten");
      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
        employee.name = name;
      }
      if (body.roleTitle !== undefined) employee.roleTitle = body.roleTitle?.trim() || null;
      if (body.phone !== undefined) employee.phone = body.phone?.trim() || null;
      if (body.email !== undefined) employee.email = cleanEmail(body.email) ?? null;
      if (body.startDate !== undefined || body.startedOn !== undefined) {
        const next = startFromWrite(body);
        employee.startDate = next;
        employee.startedOn = next;
      }
      if (body.birthday !== undefined) employee.birthday = birthdayOf(body.birthday);
      if (body.skills !== undefined) employee.skills = body.skills.trim();
      if (body.goals !== undefined) employee.goals = body.goals.trim();
      if (body.workAreaIds !== undefined) {
        requireAreas(db, body.workAreaIds);
        employee.workAreaIds = body.workAreaIds;
      }
      if (body.skillLevels !== undefined) {
        employee.skillLevels = parseSkillLevels(body.skillLevels).filter((row) => db.workAreas.some((area) => area.id === row.workAreaId));
      }
      if (body.languageLevels !== undefined) employee.languageLevels = parseLanguageLevels(body.languageLevels, "");
      if (body.hideOnboardingWhenDone !== undefined) employee.hideOnboardingWhenDone = body.hideOnboardingWhenDone === true;
      employee.updatedAt = nowIso();
      write(db);
      return presentEmployee(employee);
    }),
    archiveEmployee: (employeeId) => exclusive(() => {
      const db = read();
      const employee = db.employees.find((row) => row.id === employeeId);
      if (!employee) missing("Agenten");
      employee.active = false;
      employee.updatedAt = nowIso();
      write(db);
      return presentEmployee(employee);
    }),
    restoreEmployee: (employeeId) => exclusive(() => {
      const db = read();
      const employee = db.employees.find((row) => row.id === employeeId);
      if (!employee) missing("Agenten");
      employee.active = true;
      employee.updatedAt = nowIso();
      write(db);
      return presentEmployee(employee);
    }),

    workAreas: () => exclusive(() => read().workAreas.slice().sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort - b.sort || cmp(a.name, b.name))),
    createWorkArea: (body) => exclusive(() => {
      const db = read();
      const name = body.name?.trim() ?? "";
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      const area: WorkArea = {
        id: id(),
        name,
        minStaff: staffCount(body.minStaff, 1),
        archived: false,
        sort: db.workAreas.reduce((max, row) => Math.max(max, row.sort), -1) + 1,
        createdAt: nowIso(),
      };
      db.workAreas.push(area);
      write(db);
      return area;
    }),
    patchWorkArea: (areaId, body) => exclusive(() => {
      const db = read();
      const area = db.workAreas.find((row) => row.id === areaId);
      if (!area) missing("Arbetsområdet");
      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
        area.name = name;
      }
      if (body.minStaff !== undefined) area.minStaff = staffCount(body.minStaff, area.minStaff);
      if (body.archived !== undefined) area.archived = body.archived;
      write(db);
      return area;
    }),

    shifts: (query) => exclusive(() => {
      const from = lowerBound(query?.from);
      const to = upperBoundExclusive(query?.to);
      return read().shifts.filter((shift) => {
        if (query?.employeeId && shift.employeeId !== query.employeeId) return false;
        const start = new Date(shift.startsAt).getTime();
        const end = new Date(shift.endsAt).getTime();
        if (from !== undefined && end <= from) return false;
        if (to !== undefined && start >= to) return false;
        return true;
      }).sort((a, b) => cmp(a.startsAt, b.startsAt) || cmp(a.id, b.id));
    }),
    createShift: (body) => exclusive(() => {
      const db = read();
      if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
      if (!body.startsAt || !body.endsAt) invalid("Ange start och slut", { startsAt: "Obligatoriskt" });
      requireEmployee(db, body.employeeId);
      requireArea(db, body.workAreaId);
      const startsAt = instantIso(body.startsAt, "startsAt");
      const endsAt = instantIso(body.endsAt, "endsAt");
      assertNoOverlap(db, body.employeeId, startsAt, endsAt);
      const shift: Shift = {
        id: id(),
        employeeId: body.employeeId,
        startsAt,
        endsAt,
        workAreaId: body.workAreaId ?? null,
        note: body.note?.trim() || null,
      };
      db.shifts.push(shift);
      write(db);
      return shift;
    }),
    patchShift: (shiftId, body) => exclusive(() => {
      const db = read();
      const shift = db.shifts.find((row) => row.id === shiftId);
      if (!shift) missing("Passet");
      const employeeId = body.employeeId ?? shift.employeeId;
      const startsAt = body.startsAt ? instantIso(body.startsAt, "startsAt") : shift.startsAt;
      const endsAt = body.endsAt ? instantIso(body.endsAt, "endsAt") : shift.endsAt;
      requireEmployee(db, employeeId);
      if (body.workAreaId !== undefined) requireArea(db, body.workAreaId);
      assertNoOverlap(db, employeeId, startsAt, endsAt, shift.id);
      shift.employeeId = employeeId;
      shift.startsAt = startsAt;
      shift.endsAt = endsAt;
      if (body.workAreaId !== undefined) shift.workAreaId = body.workAreaId;
      if (body.note !== undefined) shift.note = body.note?.trim() || null;
      write(db);
      return shift;
    }),
    deleteShift: (shiftId) => exclusive(() => {
      const db = read();
      const before = db.shifts.length;
      db.shifts = db.shifts.filter((shift) => shift.id !== shiftId);
      if (db.shifts.length === before) missing("Passet");
      write(db);
    }),

    templates: () => exclusive(() => read().templates.slice().sort((a, b) => cmp(a.startTime, b.startTime) || cmp(a.name, b.name))),
    createTemplate: (body) => exclusive(() => {
      const db = read();
      const name = body.name?.trim() ?? "";
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      if (!body.startTime || !body.endTime) invalid("Ange start och slut", { startTime: "Obligatoriskt" });
      const startTime = normTime(body.startTime, "startTime");
      const endTime = normTime(body.endTime, "endTime");
      if (startTime === endTime) invalid("Sluttid måste skilja sig från starttid", { endTime: "Sluttid måste skilja sig från starttid" });
      const tpl = templateOut({ id: id(), name, startTime, endTime, overnight: false, location: body.location ?? null, createdAt: nowIso() });
      db.templates.push(tpl);
      write(db);
      return tpl;
    }),
    patchTemplate: (templateId, body) => exclusive(() => {
      const db = read();
      const tpl = db.templates.find((row) => row.id === templateId);
      if (!tpl) missing("Passmallen");
      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
        tpl.name = name;
      }
      if (body.startTime !== undefined) tpl.startTime = normTime(body.startTime, "startTime");
      if (body.endTime !== undefined) tpl.endTime = normTime(body.endTime, "endTime");
      if (tpl.startTime === tpl.endTime) invalid("Sluttid måste skilja sig från starttid", { endTime: "Sluttid måste skilja sig från starttid" });
      if (body.location !== undefined) tpl.location = body.location;
      const next = templateOut(tpl);
      Object.assign(tpl, next);
      write(db);
      return tpl;
    }),
    deleteTemplate: (templateId) => exclusive(() => {
      const db = read();
      const before = db.templates.length;
      db.templates = db.templates.filter((tpl) => tpl.id !== templateId);
      if (db.templates.length === before) missing("Passmallen");
      write(db);
    }),

    absences: (query) => exclusive(() => read().absences
      .filter((row) => !query?.employeeId || row.employeeId === query.employeeId)
      .sort((a, b) => cmp(b.startsOn, a.startsOn) || cmp(a.id, b.id))),
    createAbsence: (body) => exclusive(() => {
      const db = read();
      if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
      if (!body.kind || !ABSENCE_KINDS.has(body.kind)) invalid("Välj typ av frånvaro", { kind: "Obligatoriskt" });
      if (!body.startsOn || !body.endsOn) invalid("Ange datum", { startsOn: "Obligatoriskt" });
      requireEmployee(db, body.employeeId);
      const startsOn = assertDateOnly(body.startsOn, "startsOn");
      const endsOn = assertDateOnly(body.endsOn, "endsOn");
      if (endsOn < startsOn) invalid("Slutdatum kan inte vara före startdatum", { endsOn: "Slutdatum kan inte vara före startdatum" });
      const row: Absence = {
        id: id(),
        employeeId: body.employeeId,
        kind: body.kind,
        startsOn,
        endsOn,
        note: body.note?.trim() || null,
        createdAt: nowIso(),
      };
      db.absences.push(row);
      write(db);
      return row;
    }),
    patchAbsence: (absenceId, body) => exclusive(() => {
      const db = read();
      const row = db.absences.find((item) => item.id === absenceId);
      if (!row) missing("Frånvaron");
      if (body.employeeId !== undefined) {
        requireEmployee(db, body.employeeId);
        if (body.employeeId) row.employeeId = body.employeeId;
      }
      if (body.kind !== undefined) {
        if (!ABSENCE_KINDS.has(body.kind)) invalid("Välj typ av frånvaro", { kind: "Ogiltig typ" });
        row.kind = body.kind;
      }
      if (body.startsOn !== undefined) row.startsOn = assertDateOnly(body.startsOn, "startsOn");
      if (body.endsOn !== undefined) row.endsOn = assertDateOnly(body.endsOn, "endsOn");
      if (row.endsOn < row.startsOn) invalid("Slutdatum kan inte vara före startdatum", { endsOn: "Slutdatum kan inte vara före startdatum" });
      if (body.note !== undefined) row.note = body.note?.trim() || null;
      write(db);
      return row;
    }),
    deleteAbsence: (absenceId) => exclusive(() => {
      const db = read();
      const before = db.absences.length;
      db.absences = db.absences.filter((row) => row.id !== absenceId);
      if (db.absences.length === before) missing("Frånvaron");
      write(db);
    }),

    createCoaching: (body) => exclusive(() => {
      const db = read();
      requireEmployee(db, body.employeeId);
      if (!COACHING_KINDS.has(body.kind)) invalid("Välj typ", { kind: "Ogiltig typ" });
      const text = body.body.trim();
      if (!text) invalid("Skriv en anteckning", { body: "Obligatoriskt" });
      const stamp = nowIso();
      const entry: CoachingEntry = {
        id: id(),
        employeeId: body.employeeId,
        kind: body.kind,
        body: text,
        occurredAt: body.occurredAt ? instantIso(body.occurredAt, "occurredAt") : stamp,
        createdAt: stamp,
      };
      db.coaching.push(entry);
      if (body.kind === "one_on_one") bumpOneOnOne(db, body.employeeId);
      let followUp: FollowUp | null = null;
      if (body.remindEveryWeeks === 2 || body.remindEveryWeeks === 4) {
        const agent = db.employees.find((row) => row.id === body.employeeId);
        followUp = insertFollowUp(db, {
          title: `1:1 med ${agent?.name ?? "agent"}`,
          remindAt: reminderDue(body.remindEveryWeeks),
          allDay: false,
          employeeId: body.employeeId,
          repeat: body.remindEveryWeeks === 2 ? "biweekly" : "every4weeks",
          tag: "one_on_one",
        }, stamp);
      }
      write(db);
      return { entry, followUp };
    }),
    deleteCoaching: (entryId) => exclusive(() => {
      const db = read();
      const before = db.coaching.length;
      db.coaching = db.coaching.filter((row) => row.id !== entryId);
      if (db.coaching.length === before) missing("Anteckningen");
      write(db);
    }),

    followUps: () => exclusive(() => read().followUps.slice().sort((a, b) => cmp(a.remindAt, b.remindAt) || cmp(a.id, b.id))),
    createFollowUp: (body) => exclusive(() => {
      const db = read();
      const row = insertFollowUp(db, body);
      write(db);
      return row;
    }),
    patchFollowUp: (followId, body) => exclusive(() => {
      const db = read();
      const row = db.followUps.find((item) => item.id === followId);
      if (!row) missing("Uppföljningen");
      if (body.title !== undefined) {
        const title = body.title.trim();
        if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
        row.title = title;
      }
      if (body.employeeId !== undefined) {
        requireEmployee(db, body.employeeId);
        row.employeeId = body.employeeId;
      }
      if (body.workAreaId !== undefined) {
        requireArea(db, body.workAreaId);
        row.workAreaId = body.workAreaId;
      }
      if (body.repeat !== undefined) {
        if (!REPEATS.has(body.repeat)) invalid("Ogiltig upprepning", { repeat: "Ogiltig upprepning" });
        row.repeat = body.repeat;
      }
      if (body.tag !== undefined) {
        if (body.tag && !FOLLOW_TAGS.has(body.tag)) invalid("Ogiltig tagg", { tag: "Ogiltig tagg" });
        row.tag = body.tag;
      }
      if (body.caseId !== undefined) row.caseId = readCaseId(body.caseId);
      if (body.vip !== undefined) row.vip = body.vip === true;
      if (body.remindAt !== undefined || body.allDay !== undefined) {
        const due = resolveDue({ dueAt: body.remindAt, allDay: body.allDay }, { dueAt: row.remindAt, allDay: row.allDay });
        if (due.dueAt) row.remindAt = due.dueAt;
        if (due.allDay !== undefined) row.allDay = due.allDay;
      }
      if (body.done === true) finishFollowUp(db, row);
      else if (body.done === false) {
        row.done = false;
        row.completedAt = null;
      }
      row.updatedAt = nowIso();
      write(db);
      return row;
    }),
    completeFollowUp: (followId) => exclusive(() => {
      const db = read();
      const row = db.followUps.find((item) => item.id === followId);
      if (!row) missing("Uppföljningen");
      if (row.done) return { completed: row, next: null };
      const next = finishFollowUp(db, row);
      write(db);
      return { completed: row, next };
    }),
    snoozeFollowUp: (followId, kind: SnoozeKind) => exclusive(() => {
      const db = read();
      const row = db.followUps.find((item) => item.id === followId);
      if (!row) missing("Uppföljningen");
      const next = snoozeRemindAt(kind);
      row.remindAt = next.remindAt;
      row.allDay = false;
      row.done = false;
      row.completedAt = null;
      row.updatedAt = nowIso();
      write(db);
      return row;
    }),
    deleteFollowUp: (followId) => exclusive(() => {
      const db = read();
      const before = db.followUps.length;
      db.followUps = db.followUps.filter((row) => row.id !== followId);
      if (db.followUps.length === before) missing("Uppföljningen");
      for (const session of db.coachingSessions) {
        if (session.followUpReminderId === followId) {
          session.followUpReminderId = null;
          session.updatedAt = nowIso();
        }
      }
      write(db);
    }),

    notes: (query) => exclusive(() => sortNotes(read().notes.filter((note) => noteMatches(note, query)))),
    createNote: (body) => exclusive(() => {
      const db = read();
      const text = body.body?.trim() ?? "";
      if (!text) invalid("Skriv en anteckning", { body: "Obligatoriskt" });
      requireEmployee(db, body.employeeId);
      requireArea(db, body.workAreaId);
      if (body.tag && !NOTE_TAGS.has(body.tag)) invalid("Ogiltig tagg", { tag: "Ogiltig tagg" });
      const stamp = nowIso();
      const note: Note = {
        id: id(),
        employeeId: body.employeeId ?? null,
        workAreaId: body.workAreaId ?? null,
        tag: body.tag ?? null,
        title: body.title?.trim() || text.split("\n")[0]?.trim() || null,
        body: text,
        pinned: body.pinned === true,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.notes.push(note);
      if (note.tag === "one_on_one") bumpOneOnOne(db, note.employeeId);
      write(db);
      return note;
    }),
    patchNote: (noteId, body) => exclusive(() => {
      const db = read();
      const note = db.notes.find((row) => row.id === noteId);
      if (!note) missing("Anteckningen");
      const previousTag = note.tag;
      const previousEmployee = note.employeeId;
      if (body.body !== undefined) {
        const text = body.body.trim();
        if (!text) invalid("Skriv en anteckning", { body: "Obligatoriskt" });
        note.body = text;
      }
      if (body.title !== undefined) note.title = body.title?.trim() || null;
      if (body.employeeId !== undefined) {
        requireEmployee(db, body.employeeId);
        note.employeeId = body.employeeId;
      }
      if (body.workAreaId !== undefined) {
        requireArea(db, body.workAreaId);
        note.workAreaId = body.workAreaId;
      }
      if (body.tag !== undefined) {
        if (body.tag && !NOTE_TAGS.has(body.tag)) invalid("Ogiltig tagg", { tag: "Ogiltig tagg" });
        note.tag = body.tag;
      }
      if (body.pinned !== undefined) note.pinned = body.pinned;
      if (note.tag === "one_on_one" && note.employeeId && (previousTag !== "one_on_one" || previousEmployee !== note.employeeId)) {
        bumpOneOnOne(db, note.employeeId);
      }
      note.updatedAt = nowIso();
      write(db);
      return note;
    }),
    deleteNote: (noteId) => exclusive(() => {
      const db = read();
      const before = db.notes.length;
      db.notes = db.notes.filter((note) => note.id !== noteId);
      if (db.notes.length === before) missing("Anteckningen");
      write(db);
    }),

    checklist: (date) => exclusive(() => checklistDay(read().checklist, assertDateOnly(date, "date"))),
    setChecklistItem: (date, itemId, done) => exclusive(() => {
      const db = read();
      const day = assertDateOnly(date, "date");
      if (!isChecklistItem(itemId)) invalid("Okänd punkt", { itemId: "Okänd punkt" });
      db.checklist = withTick(db.checklist, day, itemId, done);
      write(db);
      return checklistDay(db.checklist, day);
    }),
    setChecklistEnabled: (templateId: ChecklistTemplateId, enabled) => exclusive(() => {
      const db = read();
      if (templateId !== "morning" && templateId !== "handover") invalid("Okänd rutin", { templateId: "Okänd rutin" });
      db.checklist = withEnabled(db.checklist, templateId, enabled);
      write(db);
      return checklistDay(db.checklist, stockholmToday());
    }),

    responseTemplates: () => exclusive(() => sortResponseTemplates(read().responseTemplates)),
    createResponseTemplate: (body) => exclusive(() => {
      const db = read();
      const title = body.title?.trim() ?? "";
      const text = body.body?.trim() ?? "";
      if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
      if (!text) invalid("Skriv en text", { body: "Obligatoriskt" });
      const stamp = nowIso();
      const row: ResponseTemplate = {
        id: id(),
        title,
        category: body.category?.trim() || "allmänt",
        body: text,
        usageCount: 0,
        lastUsedAt: null,
        sortOrder: body.sortOrder ?? db.responseTemplates.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.responseTemplates.push(row);
      write(db);
      return row;
    }),
    patchResponseTemplate: (templateId, body: ResponseTemplateWrite) => exclusive(() => {
      const db = read();
      const row = db.responseTemplates.find((item) => item.id === templateId);
      if (!row) missing("Snabbsvaret");
      if (body.title !== undefined) {
        const title = body.title.trim();
        if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
        row.title = title;
      }
      if (body.body !== undefined) {
        const text = body.body.trim();
        if (!text) invalid("Skriv en text", { body: "Obligatoriskt" });
        row.body = text;
      }
      if (body.category !== undefined) row.category = body.category.trim() || "allmänt";
      if (body.sortOrder !== undefined) row.sortOrder = body.sortOrder;
      row.updatedAt = nowIso();
      write(db);
      return row;
    }),
    deleteResponseTemplate: (templateId) => exclusive(() => {
      const db = read();
      const before = db.responseTemplates.length;
      db.responseTemplates = db.responseTemplates.filter((row) => row.id !== templateId);
      if (db.responseTemplates.length === before) missing("Snabbsvaret");
      write(db);
    }),
    useResponseTemplate: (templateId) => exclusive(() => {
      const db = read();
      const row = db.responseTemplates.find((item) => item.id === templateId);
      if (!row) missing("Snabbsvaret");
      row.usageCount += 1;
      row.lastUsedAt = nowIso();
      row.updatedAt = row.lastUsedAt;
      write(db);
      return row;
    }),

    coachingSessions: (query) => exclusive(() => read().coachingSessions
      .filter((row) => !query?.employeeId || row.employeeId === query.employeeId)
      .sort((a, b) => cmp(b.date, a.date) || cmp(b.createdAt, a.createdAt) || cmp(b.id, a.id))),
    createCoachingSession: (body) => exclusive(() => {
      const db = read();
      const session = insertCoachingSession(db, body);
      const followUp = body.createFollowUp ? attachCoachingFollowUp(db, session) : null;
      write(db);
      return { session, followUp };
    }),
    patchCoachingSession: (sessionId, body) => exclusive(() => {
      const db = read();
      const session = db.coachingSessions.find((row) => row.id === sessionId);
      if (!session) missing("Coachingen");
      applyCoachingSession(db, session, body);
      const followUp = body.createFollowUp ? attachCoachingFollowUp(db, session) : null;
      write(db);
      return { session, followUp };
    }),
    deleteCoachingSession: (sessionId) => exclusive(() => {
      const db = read();
      const before = db.coachingSessions.length;
      db.coachingSessions = db.coachingSessions.filter((row) => row.id !== sessionId);
      if (db.coachingSessions.length === before) missing("Coachingen");
      write(db);
    }),
    createCoachingFollowUp: (sessionId) => exclusive(() => {
      const db = read();
      const session = db.coachingSessions.find((row) => row.id === sessionId);
      if (!session) missing("Coachingen");
      const followUp = attachCoachingFollowUp(db, session);
      write(db);
      return { session, followUp };
    }),

    kpiEntries: (query) => exclusive(() => read().kpiEntries
      .filter((row) => {
        if (query?.employeeId === undefined) return true;
        if (query.employeeId === null) return row.employeeId == null;
        return row.employeeId === query.employeeId;
      })
      .sort((a, b) => cmp(b.date, a.date) || cmp(b.createdAt, a.createdAt) || cmp(b.id, a.id))),
    createKpiEntry: (body) => exclusive(() => {
      const db = read();
      const row = insertKpiEntry(db, body);
      write(db);
      return row;
    }),
    patchKpiEntry: (entryId, body) => exclusive(() => {
      const db = read();
      const row = db.kpiEntries.find((item) => item.id === entryId);
      if (!row) missing("KPI-posten");
      applyKpiEntry(db, row, body);
      write(db);
      return row;
    }),
    deleteKpiEntry: (entryId) => exclusive(() => {
      const db = read();
      const before = db.kpiEntries.length;
      db.kpiEntries = db.kpiEntries.filter((row) => row.id !== entryId);
      if (db.kpiEntries.length === before) missing("KPI-posten");
      write(db);
    }),

    onboardingItems: (employeeId) => exclusive(() => {
      const db = read();
      requireEmployee(db, employeeId);
      if (!db.employees.some((row) => row.id === employeeId)) missing("Agenten");
      return sortOnboardingItems(db.onboardingItems.filter((row) => row.employeeId === employeeId));
    }),
    seedOnboarding: (employeeId) => exclusive(() => {
      const db = read();
      const employee = db.employees.find((row) => row.id === employeeId);
      if (!employee) missing("Agenten");
      const existing = db.onboardingItems.filter((row) => row.employeeId === employeeId);
      if (existing.length === 0) db.onboardingItems.push(...seedOnboardingItems(employeeId, db.onboardingTemplate, id));
      write(db);
      return sortOnboardingItems(db.onboardingItems.filter((row) => row.employeeId === employeeId));
    }),
    createOnboardingItem: (body) => exclusive(() => {
      const db = read();
      if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
      requireEmployee(db, body.employeeId);
      const label = body.label?.trim() ?? "";
      if (!label) invalid("Skriv en punkt", { label: "Obligatoriskt" });
      const row: OnboardingItem = {
        id: id(),
        employeeId: body.employeeId,
        label,
        category: body.category?.trim() || null,
        dueDayOffset: dueOffsetOf(body.dueDayOffset),
        done: false,
        doneAt: null,
        sortOrder: body.sortOrder ?? db.onboardingItems.filter((item) => item.employeeId === body.employeeId).reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
      };
      db.onboardingItems.push(row);
      write(db);
      return row;
    }),
    patchOnboardingItem: (itemId, body) => exclusive(() => {
      const db = read();
      const row = db.onboardingItems.find((item) => item.id === itemId);
      if (!row) missing("Introduktionspunkten");
      if (body.label !== undefined) {
        const label = body.label.trim();
        if (!label) invalid("Skriv en punkt", { label: "Obligatoriskt" });
        row.label = label;
      }
      if (body.category !== undefined) row.category = body.category?.trim() || null;
      if (body.dueDayOffset !== undefined) row.dueDayOffset = dueOffsetOf(body.dueDayOffset);
      if (body.sortOrder !== undefined) row.sortOrder = body.sortOrder;
      if (body.done !== undefined) {
        row.done = body.done === true;
        row.doneAt = row.done ? (row.doneAt ?? nowIso()) : null;
      }
      write(db);
      return row;
    }),
    deleteOnboardingItem: (itemId) => exclusive(() => {
      const db = read();
      const before = db.onboardingItems.length;
      db.onboardingItems = db.onboardingItems.filter((row) => row.id !== itemId);
      if (db.onboardingItems.length === before) missing("Introduktionspunkten");
      write(db);
    }),
    setOnboardingHidden: (employeeId, hidden) => exclusive(() => {
      const db = read();
      const employee = db.employees.find((row) => row.id === employeeId);
      if (!employee) missing("Agenten");
      employee.hideOnboardingWhenDone = hidden === true;
      employee.updatedAt = nowIso();
      write(db);
      return presentEmployee(employee);
    }),

    onboardingTemplate: () => exclusive(() => cloneOnboardingTemplate(read().onboardingTemplate)),
    saveOnboardingTemplate: (items) => exclusive(() => {
      const db = read();
      try {
        db.onboardingTemplate = parseOnboardingTemplate(items);
      } catch {
        invalid("Mallen är ogiltig", { label: "Ogiltig mall" });
      }
      write(db);
      return cloneOnboardingTemplate(db.onboardingTemplate);
    }),

    incidents: () => exclusive(() => read().incidents.slice().sort((a, b) => cmp(b.startedAt, a.startedAt) || cmp(a.id, b.id))),
    createIncident: (body) => exclusive(() => {
      const db = read();
      const row = insertIncident(db, body);
      write(db);
      return row;
    }),
    patchIncident: (incidentId, body) => exclusive(() => {
      const db = read();
      const row = db.incidents.find((item) => item.id === incidentId);
      if (!row) missing("Driftstörningen");
      applyIncident(db, row, body);
      write(db);
      return row;
    }),
    deleteIncident: (incidentId) => exclusive(() => {
      const db = read();
      const before = db.incidents.length;
      db.incidents = db.incidents.filter((row) => row.id !== incidentId);
      if (db.incidents.length === before) missing("Driftstörningen");
      write(db);
    }),

    breaks: (query) => exclusive(() => read().breaks
      .filter((row) => (!query?.date || row.date === query.date) && (!query?.employeeId || row.employeeId === query.employeeId))
      .sort((a, b) => cmp(a.date, b.date) || cmp(a.startsAt, b.startsAt) || cmp(a.id, b.id))),
    createBreak: (body) => exclusive(() => {
      const db = read();
      const row = insertBreak(db, body);
      write(db);
      return row;
    }),
    patchBreak: (breakId, body) => exclusive(() => {
      const db = read();
      const row = db.breaks.find((item) => item.id === breakId);
      if (!row) missing("Rasten");
      applyBreak(db, row, body);
      write(db);
      return row;
    }),
    deleteBreak: (breakId) => exclusive(() => {
      const db = read();
      const before = db.breaks.length;
      db.breaks = db.breaks.filter((row) => row.id !== breakId);
      if (db.breaks.length === before) missing("Rasten");
      write(db);
    }),

    quickCaptures: () => exclusive(() => read().quickCaptures.slice().sort((a, b) => cmp(b.createdAt, a.createdAt) || cmp(a.id, b.id))),
    createQuickCapture: (text) => exclusive(() => {
      const db = read();
      const value = text.trim();
      if (!value) invalid("Skriv något att spara", { text: "Obligatoriskt" });
      const row: QuickCapture = { id: id(), text: value, createdAt: nowIso(), status: "inbox", convertedTo: null };
      db.quickCaptures.push(row);
      write(db);
      return row;
    }),
    convertQuickCapture: (captureId, convertedTo) => exclusive(() => {
      const db = read();
      const row = db.quickCaptures.find((item) => item.id === captureId);
      if (!row) missing("Snabbfångsten");
      if (!CAPTURE_TARGETS.has(convertedTo.type) || !convertedTo.id) invalid("Ogiltig konvertering", { convertedTo: "Ogiltig konvertering" });
      row.status = "converted";
      row.convertedTo = { type: convertedTo.type, id: convertedTo.id };
      write(db);
      return row;
    }),
    dismissQuickCapture: (captureId) => exclusive(() => {
      const db = read();
      const row = db.quickCaptures.find((item) => item.id === captureId);
      if (!row) missing("Snabbfångsten");
      row.status = "dismissed";
      row.convertedTo = null;
      write(db);
      return row;
    }),
    restoreQuickCapture: (captureId) => exclusive(() => {
      const db = read();
      const row = db.quickCaptures.find((item) => item.id === captureId);
      if (!row) missing("Snabbfångsten");
      row.status = "inbox";
      row.convertedTo = null;
      write(db);
      return row;
    }),

    teamPulses: () => exclusive(() => read().teamPulses.slice().sort((a, b) => cmp(a.date, b.date) || cmp(a.id, b.id))),
    teamPulse: (date) => exclusive(() => pulseOnDate(read().teamPulses, date ? assertDateOnly(date, "date") : stockholmToday())),
    upsertTeamPulse: (date, mood, note) => exclusive(() => {
      const db = read();
      const day = assertDateOnly(date, "date");
      db.teamPulses = db.teamPulses.filter((row) => row.date !== day);
      if (mood == null) {
        write(db);
        return null;
      }
      if (!isTeamPulseMood(mood)) invalid("Ogiltig team-puls", { mood: "Ogiltig team-puls" });
      const existingNote = typeof note === "string" ? note.trim() : "";
      const row: TeamPulse = {
        id: id(),
        date: day,
        mood,
        updatedAt: nowIso(),
        ...(existingNote ? { note: existingNote } : {}),
      };
      db.teamPulses.push(row);
      write(db);
      return row;
    }),

    contactTrends: () => exclusive(() => read().contactTrends.slice().sort((a, b) => a.sortOrder - b.sortOrder || cmp(a.label, b.label) || cmp(a.id, b.id))),
    createContactTrend: (body) => exclusive(() => {
      const db = read();
      const label = body.label?.trim() ?? "";
      if (!label) invalid("Skriv en kundtrend", { label: "Obligatoriskt" });
      requireArea(db, body.workAreaId);
      const stamp = nowIso();
      const row: ContactTrend = {
        id: id(),
        label,
        workAreaId: body.workAreaId ?? null,
        archived: false,
        sortOrder: body.sortOrder ?? db.contactTrends.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.contactTrends.push(row);
      write(db);
      return row;
    }),
    patchContactTrend: (trendId, body) => exclusive(() => {
      const db = read();
      const row = db.contactTrends.find((item) => item.id === trendId);
      if (!row) missing("Kundtrenden");
      if (body.label !== undefined) {
        const label = body.label.trim();
        if (!label) invalid("Skriv en kundtrend", { label: "Obligatoriskt" });
        row.label = label;
      }
      if (body.workAreaId !== undefined) {
        requireArea(db, body.workAreaId);
        row.workAreaId = body.workAreaId;
      }
      if (body.archived !== undefined) row.archived = body.archived;
      if (body.sortOrder !== undefined) row.sortOrder = body.sortOrder;
      row.updatedAt = nowIso();
      write(db);
      return row;
    }),
    contactTrendCounts: (weekStart) => exclusive(() => read().contactTrendCounts
      .filter((row) => !weekStart || row.weekStart === weekStart)
      .slice()
      .sort((a, b) => cmp(a.weekStart, b.weekStart) || cmp(a.trendId, b.trendId))),
    bumpContactTrend: (trendId, weekStart, delta) => exclusive(() => {
      const db = read();
      if (!db.contactTrends.some((row) => row.id === trendId)) missing("Kundtrenden");
      const monday = assertDateOnly(weekStart, "weekStart");
      if (!Number.isInteger(delta) || delta === 0) invalid("Ogiltig ändring", { delta: "Ogiltig ändring" });
      const existing = db.contactTrendCounts.find((row) => row.trendId === trendId && row.weekStart === monday);
      const count = Math.max(0, (existing?.count ?? 0) + delta);
      if (existing) existing.count = count;
      else db.contactTrendCounts.push({ trendId, weekStart: monday, count });
      write(db);
      return { trendId, weekStart: monday, count };
    }),
    resetContactTrendWeek: (weekStart) => exclusive(() => {
      const db = read();
      const monday = assertDateOnly(weekStart, "weekStart");
      db.contactTrendCounts = db.contactTrendCounts.filter((row) => row.weekStart !== monday);
      write(db);
    }),

    escalationContacts: () => exclusive(() => read().escalationContacts.slice().sort((a, b) => a.sortOrder - b.sortOrder || cmp(a.name, b.name) || cmp(a.id, b.id))),
    createEscalationContact: (body) => exclusive(() => {
      const db = read();
      const name = body.name?.trim() ?? "";
      const contact = body.contact?.trim() ?? "";
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      if (!contact) invalid("Skriv en kontaktuppgift", { contact: "Obligatoriskt" });
      const stamp = nowIso();
      const notes = body.notes?.trim();
      const row: EscalationContact = {
        id: id(),
        name,
        area: body.area?.trim() || "Teknik",
        contact,
        ...(notes ? { notes } : {}),
        sortOrder: body.sortOrder ?? db.escalationContacts.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.escalationContacts.push(row);
      write(db);
      return row;
    }),
    patchEscalationContact: (contactId, body) => exclusive(() => {
      const db = read();
      const row = db.escalationContacts.find((item) => item.id === contactId);
      if (!row) missing("Kontakten");
      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
        row.name = name;
      }
      if (body.area !== undefined) row.area = body.area.trim() || "Teknik";
      if (body.contact !== undefined) {
        const contact = body.contact.trim();
        if (!contact) invalid("Skriv en kontaktuppgift", { contact: "Obligatoriskt" });
        row.contact = contact;
      }
      if (body.notes !== undefined) {
        const notes = body.notes.trim();
        if (notes) row.notes = notes;
        else delete row.notes;
      }
      if (body.sortOrder !== undefined) row.sortOrder = body.sortOrder;
      row.updatedAt = nowIso();
      write(db);
      return row;
    }),
    deleteEscalationContact: (contactId) => exclusive(() => {
      const db = read();
      const before = db.escalationContacts.length;
      db.escalationContacts = db.escalationContacts.filter((row) => row.id !== contactId);
      if (db.escalationContacts.length === before) missing("Kontakten");
      write(db);
    }),
  };

  return {
    api,
    exportBackup: () => exclusive(() => JSON.stringify(read(), null, 2)),
    importBackup: (text) => exclusive(() => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ApiError("Filen är inte en giltig säkerhetskopia.", 422, "invalid_backup");
      }
      const db = parseBackup(parsed);
      write(db);
    }),
  };
}
