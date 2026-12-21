import { ApiError } from "./errors";
import { pages, request } from "./http";
import type {
  Absence, AbsenceWrite, BreakKind, BreakSlot, BreakWrite, ChecklistState, ChecklistTemplateId, CoachingEntry, CoachingSession, CoachingSessionKind, CoachingSessionWrite, CoachingWrite,
  ContactTrend, ContactTrendCount, ContactTrendWrite, Employee, EmployeeWrite, EscalationContact, EscalationContactWrite, FollowUp, FollowUpWrite, Incident, IncidentWrite, KpiEntry, KpiEntryWrite, LanguageLevel, LeoApi, Note, NoteQuery, NoteTag, NoteWrite,
  OnboardingItem, OnboardingItemWrite, OnboardingTemplateItem, QuickCapture, QuickCaptureTarget, ResponseTemplate, ResponseTemplateWrite,
  Shift, ShiftTemplate, ShiftWrite, SkillLevel, Task, TaskWrite, TeamPulse, TeamPulseMood, TemplateWrite, User, WorkArea, WorkAreaWrite,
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
import { addDays, stockholmDateTime, stockholmToday } from "../lib/time";

const OVERLAY_KEY = "leo.cs.overlay.v1";

type ApiEmployee = Omit<Employee, "skills" | "goals" | "workAreaIds" | "skillLevels" | "languageLevels" | "lastOneOnOneOn" | "oneOnOneIntervalDays" | "daysSinceLastOneOnOne" | "oneOnOneOverdue" | "birthday" | "startDate" | "hideOnboardingWhenDone">;
type ApiShift = Omit<Shift, "workAreaId">;
type ApiNote = Omit<Note, "workAreaId" | "tag"> & { taskId?: string | null };

type AgentExtra = {
  skills: string;
  goals: string;
  workAreaIds: string[];
  lastOneOnOneOn: string | null;
  oneOnOneIntervalDays: number;
  birthday: string | null;
  startDate: string | null;
  hideOnboardingWhenDone: boolean;
  skillLevels: SkillLevel[];
  languageLevels: LanguageLevel[];
};

function blankExtra(): AgentExtra {
  return { skills: "", goals: "", workAreaIds: [], lastOneOnOneOn: null, oneOnOneIntervalDays: 14, birthday: null, startDate: null, hideOnboardingWhenDone: false, skillLevels: [], languageLevels: [] };
}

const DEFAULT_RESPONSE_TEMPLATES: { title: string; category: string; body: string }[] = [
  { title: "Hälsning", category: "allmänt", body: "Hej! Tack för att du kontaktar oss. Hur kan jag hjälpa dig idag?" },
  { title: "Vi återkommer", category: "uppföljning", body: "Tack för ditt tålamod! Vi har tagit emot ditt ärende och återkommer till dig så snart vi har mer information." },
  { title: "Eskalering", category: "eskalering", body: "Jag har skickat ditt ärende vidare till ansvarig avdelning. Vi hör av oss när vi har ett svar. Tack för att du väntar!" },
  { title: "Avslut", category: "allmänt", body: "Tack för att du hörde av dig! Är det något mer jag kan hjälpa dig med? Ha en fin dag!" },
];

function seedResponseTemplates(): ResponseTemplate[] {
  const stamp = new Date().toISOString();
  return DEFAULT_RESPONSE_TEMPLATES.map((tpl, sortOrder) => ({
    id: crypto.randomUUID(),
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

type Overlay = {
  version: 1;
  workAreas: WorkArea[];
  absences: Absence[];
  coaching: CoachingEntry[];
  followUps: FollowUp[];
  checklist: ChecklistState;
  agentExtras: Record<string, AgentExtra>;
  shiftAreas: Record<string, string | null>;
  noteExtras: Record<string, { tag: NoteTag | null; workAreaId: string | null }>;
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

function emptyOverlay(): Overlay {
  const stamp = new Date().toISOString();
  return {
    version: 1,
    workAreas: SEEDED_AREAS.map((name, sort) => ({ id: crypto.randomUUID(), name, minStaff: 1, archived: false, sort, createdAt: stamp })),
    absences: [],
    coaching: [],
    followUps: [],
    checklist: emptyChecklist(),
    agentExtras: {},
    shiftAreas: {},
    noteExtras: {},
    responseTemplates: seedResponseTemplates(),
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

function readOverlay(): Overlay {
  const ls = globalThis.localStorage;
  if (!ls) return emptyOverlay();
  const text = ls.getItem(OVERLAY_KEY);
  if (!text) {
    const overlay = emptyOverlay();
    ls.setItem(OVERLAY_KEY, JSON.stringify(overlay));
    return overlay;
  }
  try {
    const raw = JSON.parse(text) as Overlay;
    if (!raw || raw.version !== 1 || !Array.isArray(raw.workAreas)) return emptyOverlay();
    raw.checklist = raw.checklist?.enabled ? raw.checklist : emptyChecklist();
    raw.agentExtras ??= {};
    raw.shiftAreas ??= {};
    raw.noteExtras ??= {};
    raw.absences ??= [];
    raw.coaching ??= [];
    raw.followUps ??= [];
    raw.responseTemplates ??= [];
    raw.coachingSessions ??= [];
    raw.kpiEntries ??= [];
    raw.onboardingItems ??= [];
    raw.onboardingTemplate ??= cloneOnboardingTemplate(DEFAULT_ONBOARDING_TEMPLATE);
    raw.incidents ??= [];
    raw.breaks ??= [];
    raw.quickCaptures ??= [];
    raw.teamPulses ??= [];
    raw.contactTrends ??= [];
    raw.contactTrendCounts ??= [];
    raw.escalationContacts ??= [];
    raw.followUps = raw.followUps.map((row) => ({ ...row, vip: row.vip === true }));
    return raw;
  } catch {
    return emptyOverlay();
  }
}

function writeOverlay(overlay: Overlay) {
  globalThis.localStorage?.setItem(OVERLAY_KEY, JSON.stringify(overlay));
}

function invalid(message: string, fields?: Record<string, string>): never {
  throw new ApiError(message, 422, "validation_error", fields);
}

function missing(what: string): never {
  throw new ApiError(`${what} hittades inte`, 404, "not_found");
}

function mergeEmployee(raw: ApiEmployee, overlay: Overlay, today = stockholmToday()): Employee {
  const extra = overlay.agentExtras[raw.id] ?? blankExtra();
  return {
    ...raw,
    skills: extra.skills ?? "",
    goals: extra.goals ?? "",
    workAreaIds: extra.workAreaIds ?? [],
    birthday: extra.birthday ?? null,
    startDate: extra.startDate ?? raw.startedOn ?? null,
    startedOn: extra.startDate ?? raw.startedOn ?? null,
    hideOnboardingWhenDone: extra.hideOnboardingWhenDone === true,
    skillLevels: extra.skillLevels ?? [],
    languageLevels: extra.languageLevels ?? migrateLanguagesFromSkills(extra.skills ?? "").languageLevels,
    ...oneOnOneView(extra.lastOneOnOneOn ?? null, extra.oneOnOneIntervalDays ?? 14, today),
  };
}

function bumpExtra(overlay: Overlay, employeeId: string | null | undefined) {
  if (!employeeId) return;
  const base = overlay.agentExtras[employeeId] ?? blankExtra();
  base.lastOneOnOneOn = bumpedOneOnOne(base.lastOneOnOneOn, stockholmToday());
  overlay.agentExtras[employeeId] = base;
}

function mergeShift(raw: ApiShift, overlay: Overlay): Shift {
  return { ...raw, workAreaId: overlay.shiftAreas[raw.id] ?? null, note: raw.note ?? null };
}

function mergeNote(raw: ApiNote, overlay: Overlay): Note {
  const extra = overlay.noteExtras[raw.id] ?? { tag: null, workAreaId: null };
  return {
    id: raw.id,
    employeeId: raw.employeeId,
    workAreaId: extra.workAreaId,
    tag: extra.tag,
    title: raw.title,
    body: raw.body,
    pinned: raw.pinned,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function taskIn(raw: Task): Task {
  return { ...raw, allDay: raw.allDay === true, description: raw.description ?? null, assigneeId: raw.assigneeId ?? null };
}

function apiEmployeeBody(body: EmployeeWrite): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (body.name !== undefined) out.name = body.name;
  if (body.roleTitle !== undefined) out.roleTitle = body.roleTitle;
  if (body.phone !== undefined) out.phone = body.phone;
  if (body.email !== undefined) out.email = body.email;
  if (body.startDate !== undefined) out.startedOn = body.startDate;
  else if (body.startedOn !== undefined) out.startedOn = body.startedOn;
  return out;
}

function saveExtra(overlay: Overlay, id: string, body: EmployeeWrite, previous?: AgentExtra) {
  if (body.skills === undefined && body.goals === undefined && body.workAreaIds === undefined && body.skillLevels === undefined && body.languageLevels === undefined && body.birthday === undefined && body.startDate === undefined && body.startedOn === undefined && previous) return;
  const base = previous ?? overlay.agentExtras[id] ?? blankExtra();
  let birthday = base.birthday ?? null;
  if (body.birthday !== undefined) {
    if (body.birthday == null || body.birthday === "") birthday = null;
    else if (!parseBirthday(body.birthday)) invalid("Förväntade MM-DD", { birthday: "Ogiltigt datum" });
    else birthday = normalizeBirthday(body.birthday);
  }
  const startDate = body.startDate !== undefined ? body.startDate : body.startedOn !== undefined ? body.startedOn : (base.startDate ?? null);
  overlay.agentExtras[id] = {
    skills: body.skills !== undefined ? body.skills.trim() : base.skills,
    goals: body.goals !== undefined ? body.goals.trim() : base.goals,
    workAreaIds: body.workAreaIds !== undefined ? body.workAreaIds : base.workAreaIds,
    lastOneOnOneOn: base.lastOneOnOneOn ?? null,
    oneOnOneIntervalDays: base.oneOnOneIntervalDays ?? 14,
    birthday,
    startDate: startDate || null,
    hideOnboardingWhenDone: body.hideOnboardingWhenDone !== undefined ? body.hideOnboardingWhenDone === true : (base.hideOnboardingWhenDone === true),
    skillLevels: body.skillLevels !== undefined ? body.skillLevels.filter((row) => isSkillLevelValue(row.level)) : (base.skillLevels ?? []),
    languageLevels: body.languageLevels !== undefined
      ? body.languageLevels.filter((row) => isSkillLevelValue(row.level)).map((row) => ({ language: normalizeLanguageName(row.language), level: row.level }))
      : (base.languageLevels ?? migrateLanguagesFromSkills(body.skills !== undefined ? body.skills.trim() : base.skills).languageLevels),
  };
}

function requireArea(overlay: Overlay, areaId: string | null | undefined) {
  if (!areaId) return;
  if (!overlay.workAreas.some((area) => area.id === areaId)) invalid("Okänt arbetsområde", { workAreaId: "Arbetsområdet hittades inte" });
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

export function createRemoteApi(): LeoApi {
  let chain: Promise<unknown> = Promise.resolve();
  function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = chain.then(fn);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  return {
    me: () => request<{ user: User }>("/api/v1/auth/me"),
    login: (email, password) => request<{ user: User }>("/api/v1/auth/login", {
      method: "POST", body: JSON.stringify({ email, password }),
    }),
    logout: () => request<void>("/api/v1/auth/logout", { method: "POST" }),
    logoutAll: () => request<void>("/api/v1/auth/logout-all", { method: "POST" }),

    today: (date) => exclusive(async () => {
      const day = date ?? stockholmToday();
      const overlay = readOverlay();
      const [employees, tasks, shifts] = await Promise.all([
        pages<ApiEmployee>("/api/v1/employees").then((rows) => rows.map((row) => mergeEmployee(row, overlay, day))),
        pages<Task>("/api/v1/tasks").then((rows) => rows.map(taskIn)),
        pages<ApiShift>("/api/v1/shifts", { from: addDays(day, -1), to: addDays(day, 2) }).then((rows) => rows.map((row) => mergeShift(row, overlay))),
      ]);
      const grouped = tasksForDate(tasks, day);
      return {
        date: day,
        followUps: followUpsForToday(overlay.followUps, day),
        areas: buildCoverage(overlay.workAreas, shifts, overlay.absences, employees, day),
        absences: absencesOn(overlay.absences, day),
        tasksDue: grouped.due,
        overdueTasks: grouped.overdue,
        shifts: shifts.filter((shift) => shiftCoversDate(shift, day)),
      };
    }),

    handover: (date) => exclusive(async () => {
      const day = date ?? stockholmToday();
      const overlay = readOverlay();
      const [employees, shifts] = await Promise.all([
        pages<ApiEmployee>("/api/v1/employees").then((rows) => rows.map((row) => mergeEmployee(row, overlay, day))),
        pages<ApiShift>("/api/v1/shifts", { from: addDays(day, -1), to: addDays(day, 2) }).then((rows) => rows.map((row) => mergeShift(row, overlay))),
      ]);
      return handoverSummary({
        date: day,
        employees,
        shifts,
        workAreas: overlay.workAreas,
        absences: overlay.absences,
        followUps: overlay.followUps,
        incidents: overlay.incidents,
      });
    }),

    tasks: () => pages<Task>("/api/v1/tasks").then((rows) => rows.map(taskIn)),
    createTask: (body: TaskWrite) => request<Task>("/api/v1/tasks", { method: "POST", body: JSON.stringify(body) }).then(taskIn),
    patchTask: (id, body) => request<Task>(`/api/v1/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) }).then(taskIn),
    deleteTask: (id) => request<void>(`/api/v1/tasks/${id}`, { method: "DELETE" }),

    employees: (query) => exclusive(async () => {
      const overlay = readOverlay();
      const rows = await pages<ApiEmployee>("/api/v1/employees", query ?? {});
      return rows.map((row) => mergeEmployee(row, overlay));
    }),
    employee: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const raw = await request<ApiEmployee & { upcomingShifts: ApiShift[]; openTasks: Task[]; latestNotes: ApiNote[] }>(`/api/v1/employees/${id}`);
      const employee = mergeEmployee(raw, overlay);
      return {
        ...employee,
        upcomingShifts: (raw.upcomingShifts ?? []).map((shift) => mergeShift(shift, overlay)),
        openTasks: (raw.openTasks ?? []).map(taskIn),
        latestNotes: (raw.latestNotes ?? []).map((note) => mergeNote(note, overlay)),
        coaching: overlay.coaching.filter((row) => row.employeeId === id).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
        coachingSessions: overlay.coachingSessions.filter((row) => row.employeeId === id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
        kpiEntries: overlay.kpiEntries.filter((row) => row.employeeId === id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
        onboardingItems: sortOnboardingItems(overlay.onboardingItems.filter((row) => row.employeeId === id)),
        absences: overlay.absences.filter((row) => row.employeeId === id).sort((a, b) => b.startsOn.localeCompare(a.startsOn)),
        openFollowUps: overlay.followUps.filter((row) => row.employeeId === id && !row.done).sort((a, b) => a.remindAt.localeCompare(b.remindAt)),
      };
    }),
    createEmployee: (body) => exclusive(async () => {
      const overlay = readOverlay();
      for (const areaId of body.workAreaIds ?? []) requireArea(overlay, areaId);
      const created = await request<ApiEmployee>("/api/v1/employees", { method: "POST", body: JSON.stringify(apiEmployeeBody(body)) });
      saveExtra(overlay, created.id, body);
      overlay.onboardingItems.push(...seedOnboardingItems(created.id, overlay.onboardingTemplate, () => crypto.randomUUID()));
      writeOverlay(overlay);
      return mergeEmployee(created, overlay);
    }),
    patchEmployee: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      if (body.workAreaIds) for (const areaId of body.workAreaIds) requireArea(overlay, areaId);
      const apiBody = apiEmployeeBody(body);
      const updated = Object.keys(apiBody).length
        ? await request<ApiEmployee>(`/api/v1/employees/${id}`, { method: "PATCH", body: JSON.stringify(apiBody) })
        : await request<ApiEmployee>(`/api/v1/employees/${id}`);
      saveExtra(overlay, id, body);
      writeOverlay(overlay);
      return mergeEmployee(updated, overlay);
    }),
    archiveEmployee: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const updated = await request<ApiEmployee>(`/api/v1/employees/${id}/archive`, { method: "POST" });
      return mergeEmployee(updated, overlay);
    }),
    restoreEmployee: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const updated = await request<ApiEmployee>(`/api/v1/employees/${id}/restore`, { method: "POST" });
      return mergeEmployee(updated, overlay);
    }),

    workAreas: () => exclusive(async () => readOverlay().workAreas.slice().sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort - b.sort)),
    createWorkArea: (body: WorkAreaWrite) => exclusive(async () => {
      const name = body.name?.trim() ?? "";
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      if (body.minStaff != null && (!Number.isInteger(body.minStaff) || body.minStaff < 0 || body.minStaff > 99)) {
        invalid("Minsta bemanning måste vara ett heltal från 0 till 99", { minStaff: "Ogiltigt tal" });
      }
      const overlay = readOverlay();
      const area: WorkArea = {
        id: crypto.randomUUID(),
        name,
        minStaff: body.minStaff ?? 1,
        archived: false,
        sort: overlay.workAreas.reduce((max, row) => Math.max(max, row.sort), -1) + 1,
        createdAt: new Date().toISOString(),
      };
      overlay.workAreas.push(area);
      writeOverlay(overlay);
      return area;
    }),
    patchWorkArea: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const area = overlay.workAreas.find((row) => row.id === id);
      if (!area) missing("Arbetsområdet");
      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
        area.name = name;
      }
      if (body.minStaff !== undefined) {
        if (!Number.isInteger(body.minStaff) || body.minStaff < 0 || body.minStaff > 99) invalid("Minsta bemanning måste vara ett heltal från 0 till 99", { minStaff: "Ogiltigt tal" });
        area.minStaff = body.minStaff;
      }
      if (body.archived !== undefined) area.archived = body.archived;
      writeOverlay(overlay);
      return area;
    }),

    shifts: (query) => exclusive(async () => {
      const overlay = readOverlay();
      const rows = await pages<ApiShift>("/api/v1/shifts", query ?? {});
      return rows.map((row) => mergeShift(row, overlay));
    }),
    createShift: (body: ShiftWrite) => exclusive(async () => {
      const overlay = readOverlay();
      requireArea(overlay, body.workAreaId);
      const raw = await request<ApiShift>("/api/v1/shifts", {
        method: "POST",
        body: JSON.stringify({ employeeId: body.employeeId, startsAt: body.startsAt, endsAt: body.endsAt, note: body.note ?? null }),
      });
      if (body.workAreaId !== undefined) overlay.shiftAreas[raw.id] = body.workAreaId;
      writeOverlay(overlay);
      return mergeShift(raw, overlay);
    }),
    patchShift: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      requireArea(overlay, body.workAreaId);
      const apiBody: Record<string, unknown> = {};
      if (body.employeeId !== undefined) apiBody.employeeId = body.employeeId;
      if (body.startsAt !== undefined) apiBody.startsAt = body.startsAt;
      if (body.endsAt !== undefined) apiBody.endsAt = body.endsAt;
      if (body.note !== undefined) apiBody.note = body.note;
      const raw = Object.keys(apiBody).length
        ? await request<ApiShift>(`/api/v1/shifts/${id}`, { method: "PATCH", body: JSON.stringify(apiBody) })
        : await request<ApiShift>(`/api/v1/shifts/${id}`);
      if (body.workAreaId !== undefined) overlay.shiftAreas[id] = body.workAreaId;
      writeOverlay(overlay);
      return mergeShift(raw, overlay);
    }),
    deleteShift: (id) => exclusive(async () => {
      await request<void>(`/api/v1/shifts/${id}`, { method: "DELETE" });
      const overlay = readOverlay();
      delete overlay.shiftAreas[id];
      writeOverlay(overlay);
    }),

    templates: () => pages<ShiftTemplate>("/api/v1/shift-templates"),
    createTemplate: (body: TemplateWrite) => request<ShiftTemplate>("/api/v1/shift-templates", { method: "POST", body: JSON.stringify(body) }),
    patchTemplate: (id, body) => request<ShiftTemplate>(`/api/v1/shift-templates/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    deleteTemplate: (id) => request<void>(`/api/v1/shift-templates/${id}`, { method: "DELETE" }),

    absences: (query) => exclusive(async () => readOverlay().absences
      .filter((row) => !query?.employeeId || row.employeeId === query.employeeId)
      .sort((a, b) => b.startsOn.localeCompare(a.startsOn))),
    createAbsence: (body: AbsenceWrite) => exclusive(async () => {
      if (!body.employeeId || !body.kind || !body.startsOn || !body.endsOn) invalid("Fyll i frånvaron");
      if (body.endsOn < body.startsOn) invalid("Slutdatum kan inte vara före startdatum", { endsOn: "Slutdatum kan inte vara före startdatum" });
      const overlay = readOverlay();
      const row: Absence = {
        id: crypto.randomUUID(),
        employeeId: body.employeeId,
        kind: body.kind,
        startsOn: body.startsOn,
        endsOn: body.endsOn,
        note: body.note?.trim() || null,
        createdAt: new Date().toISOString(),
      };
      overlay.absences.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchAbsence: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.absences.find((item) => item.id === id);
      if (!row) missing("Frånvaron");
      if (body.employeeId) row.employeeId = body.employeeId;
      if (body.kind) row.kind = body.kind;
      if (body.startsOn) row.startsOn = body.startsOn;
      if (body.endsOn) row.endsOn = body.endsOn;
      if (row.endsOn < row.startsOn) invalid("Slutdatum kan inte vara före startdatum", { endsOn: "Slutdatum kan inte vara före startdatum" });
      if (body.note !== undefined) row.note = body.note?.trim() || null;
      writeOverlay(overlay);
      return row;
    }),
    deleteAbsence: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.absences.length;
      overlay.absences = overlay.absences.filter((row) => row.id !== id);
      if (overlay.absences.length === before) missing("Frånvaron");
      writeOverlay(overlay);
    }),

    createCoaching: (body: CoachingWrite) => exclusive(async () => {
      const text = body.body.trim();
      if (!text) invalid("Skriv en anteckning", { body: "Obligatoriskt" });
      const overlay = readOverlay();
      const stamp = new Date().toISOString();
      const entry: CoachingEntry = {
        id: crypto.randomUUID(),
        employeeId: body.employeeId,
        kind: body.kind,
        body: text,
        occurredAt: body.occurredAt ?? stamp,
        createdAt: stamp,
      };
      overlay.coaching.push(entry);
      if (body.kind === "one_on_one") bumpExtra(overlay, body.employeeId);
      let followUp: FollowUp | null = null;
      if (body.remindEveryWeeks === 2 || body.remindEveryWeeks === 4) {
        const employees = await pages<ApiEmployee>("/api/v1/employees");
        const name = employees.find((row) => row.id === body.employeeId)?.name ?? "agent";
        followUp = {
          id: crypto.randomUUID(),
          title: `1:1 med ${name}`,
          remindAt: reminderDue(body.remindEveryWeeks),
          allDay: false,
          employeeId: body.employeeId,
          workAreaId: null,
          repeat: body.remindEveryWeeks === 2 ? "biweekly" : "every4weeks",
          tag: "one_on_one",
          caseId: null,
          done: false,
          completedAt: null,
          createdAt: stamp,
          updatedAt: stamp,
        };
        overlay.followUps.push(followUp);
      }
      writeOverlay(overlay);
      return { entry, followUp };
    }),
    deleteCoaching: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.coaching.length;
      overlay.coaching = overlay.coaching.filter((row) => row.id !== id);
      if (overlay.coaching.length === before) missing("Anteckningen");
      writeOverlay(overlay);
    }),

    followUps: () => exclusive(async () => readOverlay().followUps.slice().sort((a, b) => a.remindAt.localeCompare(b.remindAt))),
    createFollowUp: (body: FollowUpWrite) => exclusive(async () => {
      const title = body.title?.trim() ?? "";
      if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
      const overlay = readOverlay();
      requireArea(overlay, body.workAreaId);
      const stamp = new Date().toISOString();
      const raw = body.remindAt ?? stockholmToday();
      const allDay = body.allDay ?? raw.length === 10;
      const remindAt = raw.length === 10 ? stockholmDateTime(raw, "00:00").toISOString() : new Date(raw).toISOString();
      const row: FollowUp = {
        id: crypto.randomUUID(),
        title,
        remindAt,
        allDay,
        employeeId: body.employeeId ?? null,
        workAreaId: body.workAreaId ?? null,
        repeat: body.repeat ?? "none",
        tag: body.tag ?? null,
        caseId: normalizeCaseId(body.caseId),
        vip: body.vip === true,
        done: false,
        completedAt: null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      overlay.followUps.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchFollowUp: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.followUps.find((item) => item.id === id);
      if (!row) missing("Uppföljningen");
      const wasDone = row.done;
      if (body.title !== undefined) row.title = body.title.trim();
      if (body.employeeId !== undefined) row.employeeId = body.employeeId;
      if (body.workAreaId !== undefined) {
        requireArea(overlay, body.workAreaId);
        row.workAreaId = body.workAreaId;
      }
      if (body.repeat !== undefined) row.repeat = body.repeat;
      if (body.tag !== undefined) row.tag = body.tag;
      if (body.caseId !== undefined) row.caseId = normalizeCaseId(body.caseId);
      if (body.vip !== undefined) row.vip = body.vip === true;
      if (body.remindAt) row.remindAt = body.remindAt.length === 10 ? stockholmDateTime(body.remindAt, "00:00").toISOString() : new Date(body.remindAt).toISOString();
      if (body.allDay !== undefined) row.allDay = body.allDay;
      if (body.done === true && !wasDone) {
        row.done = true;
        row.completedAt = new Date().toISOString();
        if (row.tag === "one_on_one") bumpExtra(overlay, row.employeeId);
        const upcoming = nextRemindAt(row);
        if (upcoming) {
          overlay.followUps.push({
            ...row,
            id: crypto.randomUUID(),
            remindAt: upcoming.remindAt,
            allDay: upcoming.allDay,
            done: false,
            completedAt: null,
            createdAt: row.completedAt,
            updatedAt: row.completedAt,
          });
        }
      } else if (body.done === false) {
        row.done = false;
        row.completedAt = null;
      }
      row.updatedAt = new Date().toISOString();
      writeOverlay(overlay);
      return row;
    }),
    completeFollowUp: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.followUps.find((item) => item.id === id);
      if (!row) missing("Uppföljningen");
      if (row.done) return { completed: row, next: null };
      const stamp = new Date().toISOString();
      row.done = true;
      row.completedAt = stamp;
      row.updatedAt = stamp;
      if (row.tag === "one_on_one") bumpExtra(overlay, row.employeeId);
      const upcoming = nextRemindAt(row);
      let next: FollowUp | null = null;
      if (upcoming) {
        next = { ...row, id: crypto.randomUUID(), remindAt: upcoming.remindAt, allDay: upcoming.allDay, done: false, completedAt: null, createdAt: stamp, updatedAt: stamp };
        overlay.followUps.push(next);
      }
      writeOverlay(overlay);
      return { completed: row, next };
    }),
    snoozeFollowUp: (id, kind) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.followUps.find((item) => item.id === id);
      if (!row) missing("Uppföljningen");
      const next = snoozeRemindAt(kind);
      row.remindAt = next.remindAt;
      row.allDay = false;
      row.done = false;
      row.completedAt = null;
      row.updatedAt = new Date().toISOString();
      writeOverlay(overlay);
      return row;
    }),
    deleteFollowUp: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.followUps.length;
      overlay.followUps = overlay.followUps.filter((row) => row.id !== id);
      if (overlay.followUps.length === before) missing("Uppföljningen");
      for (const session of overlay.coachingSessions) {
        if (session.followUpReminderId === id) session.followUpReminderId = null;
      }
      writeOverlay(overlay);
    }),

    notes: (query) => exclusive(async () => {
      const overlay = readOverlay();
      const rows = (await pages<ApiNote>("/api/v1/notes")).map((row) => mergeNote(row, overlay));
      return rows.filter((note) => noteMatches(note, query)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
    }),
    createNote: (body: NoteWrite) => exclusive(async () => {
      const text = body.body?.trim() ?? "";
      if (!text) invalid("Skriv en anteckning", { body: "Obligatoriskt" });
      const overlay = readOverlay();
      requireArea(overlay, body.workAreaId);
      const raw = await request<ApiNote>("/api/v1/notes", {
        method: "POST",
        body: JSON.stringify({
          body: text,
          title: body.title ?? null,
          employeeId: body.employeeId ?? null,
          pinned: body.pinned === true,
        }),
      });
      overlay.noteExtras[raw.id] = { tag: body.tag ?? null, workAreaId: body.workAreaId ?? null };
      if (body.tag === "one_on_one") bumpExtra(overlay, body.employeeId ?? null);
      writeOverlay(overlay);
      return mergeNote(raw, overlay);
    }),
    patchNote: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      requireArea(overlay, body.workAreaId);
      const apiBody: Record<string, unknown> = {};
      if (body.body !== undefined) apiBody.body = body.body;
      if (body.title !== undefined) apiBody.title = body.title;
      if (body.employeeId !== undefined) apiBody.employeeId = body.employeeId;
      if (body.pinned !== undefined) apiBody.pinned = body.pinned;
      const raw = Object.keys(apiBody).length
        ? await request<ApiNote>(`/api/v1/notes/${id}`, { method: "PATCH", body: JSON.stringify(apiBody) })
        : await request<ApiNote>(`/api/v1/notes/${id}`);
      const prev = overlay.noteExtras[id] ?? { tag: null, workAreaId: null };
      overlay.noteExtras[id] = {
        tag: body.tag !== undefined ? body.tag : prev.tag,
        workAreaId: body.workAreaId !== undefined ? body.workAreaId : prev.workAreaId,
      };
      writeOverlay(overlay);
      return mergeNote(raw, overlay);
    }),
    deleteNote: (id) => exclusive(async () => {
      await request<void>(`/api/v1/notes/${id}`, { method: "DELETE" });
      const overlay = readOverlay();
      delete overlay.noteExtras[id];
      writeOverlay(overlay);
    }),

    checklist: (date) => exclusive(async () => checklistDay(readOverlay().checklist, date)),
    setChecklistItem: (date, itemId, done) => exclusive(async () => {
      if (!isChecklistItem(itemId)) invalid("Okänd punkt", { itemId: "Okänd punkt" });
      const overlay = readOverlay();
      overlay.checklist = withTick(overlay.checklist, date, itemId, done);
      writeOverlay(overlay);
      return checklistDay(overlay.checklist, date);
    }),
    setChecklistEnabled: (id: ChecklistTemplateId, enabled) => exclusive(async () => {
      const overlay = readOverlay();
      overlay.checklist = withEnabled(overlay.checklist, id, enabled);
      writeOverlay(overlay);
      return checklistDay(overlay.checklist, stockholmToday());
    }),

    responseTemplates: () => exclusive(async () => readOverlay().responseTemplates.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title, "sv"))),
    createResponseTemplate: (body: ResponseTemplateWrite) => exclusive(async () => {
      const title = body.title?.trim() ?? "";
      const text = body.body?.trim() ?? "";
      if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
      if (!text) invalid("Skriv en text", { body: "Obligatoriskt" });
      const overlay = readOverlay();
      const stamp = new Date().toISOString();
      const row: ResponseTemplate = {
        id: crypto.randomUUID(),
        title,
        category: body.category?.trim() || "allmänt",
        body: text,
        usageCount: 0,
        lastUsedAt: null,
        sortOrder: body.sortOrder ?? overlay.responseTemplates.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        createdAt: stamp,
        updatedAt: stamp,
      };
      overlay.responseTemplates.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchResponseTemplate: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.responseTemplates.find((item) => item.id === id);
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
      row.updatedAt = new Date().toISOString();
      writeOverlay(overlay);
      return row;
    }),
    deleteResponseTemplate: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.responseTemplates.length;
      overlay.responseTemplates = overlay.responseTemplates.filter((row) => row.id !== id);
      if (overlay.responseTemplates.length === before) missing("Snabbsvaret");
      writeOverlay(overlay);
    }),
    useResponseTemplate: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.responseTemplates.find((item) => item.id === id);
      if (!row) missing("Snabbsvaret");
      row.usageCount += 1;
      row.lastUsedAt = new Date().toISOString();
      row.updatedAt = row.lastUsedAt;
      writeOverlay(overlay);
      return row;
    }),

    coachingSessions: (query) => exclusive(async () => readOverlay().coachingSessions
      .filter((row) => !query?.employeeId || row.employeeId === query.employeeId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))),
    createCoachingSession: (body) => exclusive(async () => {
      const overlay = readOverlay();
      const session = writeRemoteSession(overlay, body);
      const followUp = body.createFollowUp ? attachRemoteFollowUp(overlay, session) : null;
      writeOverlay(overlay);
      return { session, followUp };
    }),
    patchCoachingSession: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const session = overlay.coachingSessions.find((row) => row.id === id);
      if (!session) missing("Coachingen");
      applyRemoteSession(session, body);
      const followUp = body.createFollowUp ? attachRemoteFollowUp(overlay, session) : null;
      writeOverlay(overlay);
      return { session, followUp };
    }),
    deleteCoachingSession: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.coachingSessions.length;
      overlay.coachingSessions = overlay.coachingSessions.filter((row) => row.id !== id);
      if (overlay.coachingSessions.length === before) missing("Coachingen");
      writeOverlay(overlay);
    }),
    createCoachingFollowUp: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const session = overlay.coachingSessions.find((row) => row.id === id);
      if (!session) missing("Coachingen");
      const followUp = attachRemoteFollowUp(overlay, session);
      writeOverlay(overlay);
      return { session, followUp };
    }),

    kpiEntries: (query) => exclusive(async () => readOverlay().kpiEntries
      .filter((row) => query?.employeeId === undefined ? true : query.employeeId === null ? row.employeeId == null : row.employeeId === query.employeeId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))),
    createKpiEntry: (body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = writeRemoteKpi(overlay, body);
      writeOverlay(overlay);
      return row;
    }),
    patchKpiEntry: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.kpiEntries.find((item) => item.id === id);
      if (!row) missing("KPI-posten");
      applyRemoteKpi(overlay, row, body);
      writeOverlay(overlay);
      return row;
    }),
    deleteKpiEntry: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.kpiEntries.length;
      overlay.kpiEntries = overlay.kpiEntries.filter((row) => row.id !== id);
      if (overlay.kpiEntries.length === before) missing("KPI-posten");
      writeOverlay(overlay);
    }),

    onboardingItems: (employeeId) => exclusive(async () => sortOnboardingItems(readOverlay().onboardingItems.filter((row) => row.employeeId === employeeId))),
    seedOnboarding: (employeeId) => exclusive(async () => {
      const overlay = readOverlay();
      if (!overlay.onboardingItems.some((row) => row.employeeId === employeeId)) {
        overlay.onboardingItems.push(...seedOnboardingItems(employeeId, overlay.onboardingTemplate, () => crypto.randomUUID()));
        writeOverlay(overlay);
      }
      return sortOnboardingItems(overlay.onboardingItems.filter((row) => row.employeeId === employeeId));
    }),
    createOnboardingItem: (body: OnboardingItemWrite) => exclusive(async () => {
      if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
      const label = body.label?.trim() ?? "";
      if (!label) invalid("Skriv en punkt", { label: "Obligatoriskt" });
      const overlay = readOverlay();
      const row: OnboardingItem = {
        id: crypto.randomUUID(),
        employeeId: body.employeeId,
        label,
        category: body.category?.trim() || null,
        dueDayOffset: body.dueDayOffset ?? null,
        done: false,
        doneAt: null,
        sortOrder: body.sortOrder ?? overlay.onboardingItems.filter((item) => item.employeeId === body.employeeId).reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
      };
      overlay.onboardingItems.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchOnboardingItem: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.onboardingItems.find((item) => item.id === id);
      if (!row) missing("Introduktionspunkten");
      if (body.label !== undefined) {
        const label = body.label.trim();
        if (!label) invalid("Skriv en punkt", { label: "Obligatoriskt" });
        row.label = label;
      }
      if (body.category !== undefined) row.category = body.category?.trim() || null;
      if (body.dueDayOffset !== undefined) row.dueDayOffset = body.dueDayOffset;
      if (body.sortOrder !== undefined) row.sortOrder = body.sortOrder;
      if (body.done !== undefined) {
        row.done = body.done === true;
        row.doneAt = row.done ? (row.doneAt ?? new Date().toISOString()) : null;
      }
      writeOverlay(overlay);
      return row;
    }),
    deleteOnboardingItem: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.onboardingItems.length;
      overlay.onboardingItems = overlay.onboardingItems.filter((row) => row.id !== id);
      if (overlay.onboardingItems.length === before) missing("Introduktionspunkten");
      writeOverlay(overlay);
    }),
    setOnboardingHidden: (employeeId, hidden) => exclusive(async () => {
      const overlay = readOverlay();
      const extra = overlay.agentExtras[employeeId] ?? blankExtra();
      extra.hideOnboardingWhenDone = hidden === true;
      overlay.agentExtras[employeeId] = extra;
      writeOverlay(overlay);
      const raw = await request<ApiEmployee>(`/api/v1/employees/${employeeId}`);
      return mergeEmployee(raw, overlay);
    }),

    onboardingTemplate: () => exclusive(async () => cloneOnboardingTemplate(readOverlay().onboardingTemplate)),
    saveOnboardingTemplate: (items) => exclusive(async () => {
      const overlay = readOverlay();
      overlay.onboardingTemplate = cloneOnboardingTemplate(items.filter((item) => item.label.trim()).map((item, index) => ({
        label: item.label.trim(),
        category: item.category ?? null,
        dueDayOffset: item.dueDayOffset ?? null,
        sortOrder: item.sortOrder ?? index,
      })));
      writeOverlay(overlay);
      return cloneOnboardingTemplate(overlay.onboardingTemplate);
    }),

    incidents: () => exclusive(async () => readOverlay().incidents.slice().sort((a, b) => b.startedAt.localeCompare(a.startedAt))),
    createIncident: (body: IncidentWrite) => exclusive(async () => {
      const overlay = readOverlay();
      const title = body.title?.trim() ?? "";
      if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
      for (const areaId of body.workAreaIds ?? []) requireArea(overlay, areaId);
      const stamp = new Date().toISOString();
      const row: Incident = {
        id: crypto.randomUUID(),
        title,
        startedAt: body.startedAt ?? stamp,
        resolvedAt: body.resolvedAt ?? null,
        workAreaIds: body.workAreaIds ?? [],
        workaround: body.workaround?.trim() ?? "",
        ticketId: normalizeCaseId(body.ticketId),
        createdAt: stamp,
        updatedAt: stamp,
      };
      overlay.incidents.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchIncident: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.incidents.find((item) => item.id === id);
      if (!row) missing("Driftstörningen");
      if (body.title !== undefined) row.title = body.title.trim();
      if (body.startedAt !== undefined) row.startedAt = body.startedAt;
      if (body.resolvedAt !== undefined) row.resolvedAt = body.resolvedAt;
      if (body.workAreaIds !== undefined) {
        for (const areaId of body.workAreaIds) requireArea(overlay, areaId);
        row.workAreaIds = body.workAreaIds;
      }
      if (body.workaround !== undefined) row.workaround = body.workaround.trim();
      if (body.ticketId !== undefined) row.ticketId = normalizeCaseId(body.ticketId);
      row.updatedAt = new Date().toISOString();
      writeOverlay(overlay);
      return row;
    }),
    deleteIncident: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.incidents.length;
      overlay.incidents = overlay.incidents.filter((row) => row.id !== id);
      if (overlay.incidents.length === before) missing("Driftstörningen");
      writeOverlay(overlay);
    }),

    breaks: (query) => exclusive(async () => readOverlay().breaks
      .filter((row) => (!query?.date || row.date === query.date) && (!query?.employeeId || row.employeeId === query.employeeId))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))),
    createBreak: (body: BreakWrite) => exclusive(async () => {
      const overlay = readOverlay();
      if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
      if (body.kind !== "break" && body.kind !== "lunch") invalid("Välj rast eller lunch", { kind: "Obligatoriskt" });
      if (!body.startsAt || !body.endsAt) invalid("Ange start och slut", { startsAt: "Obligatoriskt" });
      requireArea(overlay, body.workAreaId);
      const stamp = new Date().toISOString();
      const row: BreakSlot = {
        id: crypto.randomUUID(),
        employeeId: body.employeeId,
        date: body.date ?? stockholmToday(),
        kind: body.kind as BreakKind,
        startsAt: body.startsAt.slice(0, 5),
        endsAt: body.endsAt.slice(0, 5),
        workAreaId: body.workAreaId ?? null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      overlay.breaks.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchBreak: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.breaks.find((item) => item.id === id);
      if (!row) missing("Rasten");
      if (body.employeeId) row.employeeId = body.employeeId;
      if (body.date) row.date = body.date;
      if (body.kind) row.kind = body.kind;
      if (body.startsAt) row.startsAt = body.startsAt.slice(0, 5);
      if (body.endsAt) row.endsAt = body.endsAt.slice(0, 5);
      if (body.workAreaId !== undefined) {
        requireArea(overlay, body.workAreaId);
        row.workAreaId = body.workAreaId;
      }
      row.updatedAt = new Date().toISOString();
      writeOverlay(overlay);
      return row;
    }),
    deleteBreak: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.breaks.length;
      overlay.breaks = overlay.breaks.filter((row) => row.id !== id);
      if (overlay.breaks.length === before) missing("Rasten");
      writeOverlay(overlay);
    }),

    quickCaptures: () => exclusive(async () => readOverlay().quickCaptures.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))),
    createQuickCapture: (text) => exclusive(async () => {
      const overlay = readOverlay();
      const value = text.trim();
      if (!value) invalid("Skriv något att spara", { text: "Obligatoriskt" });
      const row: QuickCapture = { id: crypto.randomUUID(), text: value, createdAt: new Date().toISOString(), status: "inbox", convertedTo: null };
      overlay.quickCaptures.push(row);
      writeOverlay(overlay);
      return row;
    }),
    convertQuickCapture: (id, convertedTo: { type: QuickCaptureTarget; id: string }) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.quickCaptures.find((item) => item.id === id);
      if (!row) missing("Snabbfångsten");
      row.status = "converted";
      row.convertedTo = convertedTo;
      writeOverlay(overlay);
      return row;
    }),
    dismissQuickCapture: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.quickCaptures.find((item) => item.id === id);
      if (!row) missing("Snabbfångsten");
      row.status = "dismissed";
      row.convertedTo = null;
      writeOverlay(overlay);
      return row;
    }),
    restoreQuickCapture: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.quickCaptures.find((item) => item.id === id);
      if (!row) missing("Snabbfångsten");
      row.status = "inbox";
      row.convertedTo = null;
      writeOverlay(overlay);
      return row;
    }),

    teamPulses: () => exclusive(async () => readOverlay().teamPulses.slice().sort((a, b) => a.date.localeCompare(b.date))),
    teamPulse: (date) => exclusive(async () => pulseOnDate(readOverlay().teamPulses, date ?? stockholmToday())),
    upsertTeamPulse: (date, mood: TeamPulseMood | null, note) => exclusive(async () => {
      const overlay = readOverlay();
      overlay.teamPulses = overlay.teamPulses.filter((row) => row.date !== date);
      if (mood == null) {
        writeOverlay(overlay);
        return null;
      }
      if (!isTeamPulseMood(mood)) invalid("Ogiltig team-puls", { mood: "Ogiltig team-puls" });
      const trimmed = typeof note === "string" ? note.trim() : "";
      const row: TeamPulse = { id: crypto.randomUUID(), date, mood, updatedAt: new Date().toISOString(), ...(trimmed ? { note: trimmed } : {}) };
      overlay.teamPulses.push(row);
      writeOverlay(overlay);
      return row;
    }),

    contactTrends: () => exclusive(async () => readOverlay().contactTrends.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, "sv"))),
    createContactTrend: (body: ContactTrendWrite) => exclusive(async () => {
      const overlay = readOverlay();
      const label = body.label?.trim() ?? "";
      if (!label) invalid("Skriv en kundtrend", { label: "Obligatoriskt" });
      requireArea(overlay, body.workAreaId);
      const stamp = new Date().toISOString();
      const row: ContactTrend = {
        id: crypto.randomUUID(),
        label,
        workAreaId: body.workAreaId ?? null,
        archived: false,
        sortOrder: body.sortOrder ?? overlay.contactTrends.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        createdAt: stamp,
        updatedAt: stamp,
      };
      overlay.contactTrends.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchContactTrend: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.contactTrends.find((item) => item.id === id);
      if (!row) missing("Kundtrenden");
      if (body.label !== undefined) {
        const label = body.label.trim();
        if (!label) invalid("Skriv en kundtrend", { label: "Obligatoriskt" });
        row.label = label;
      }
      if (body.workAreaId !== undefined) {
        requireArea(overlay, body.workAreaId);
        row.workAreaId = body.workAreaId;
      }
      if (body.archived !== undefined) row.archived = body.archived;
      if (body.sortOrder !== undefined) row.sortOrder = body.sortOrder;
      row.updatedAt = new Date().toISOString();
      writeOverlay(overlay);
      return row;
    }),
    contactTrendCounts: (weekStart) => exclusive(async () => readOverlay().contactTrendCounts.filter((row) => !weekStart || row.weekStart === weekStart)),
    bumpContactTrend: (trendId, weekStart, delta) => exclusive(async () => {
      const overlay = readOverlay();
      if (!overlay.contactTrends.some((row) => row.id === trendId)) missing("Kundtrenden");
      if (!Number.isInteger(delta) || delta === 0) invalid("Ogiltig ändring", { delta: "Ogiltig ändring" });
      const existing = overlay.contactTrendCounts.find((row) => row.trendId === trendId && row.weekStart === weekStart);
      const count = Math.max(0, (existing?.count ?? 0) + delta);
      if (existing) existing.count = count;
      else overlay.contactTrendCounts.push({ trendId, weekStart, count });
      writeOverlay(overlay);
      return { trendId, weekStart, count };
    }),
    resetContactTrendWeek: (weekStart) => exclusive(async () => {
      const overlay = readOverlay();
      overlay.contactTrendCounts = overlay.contactTrendCounts.filter((row) => row.weekStart !== weekStart);
      writeOverlay(overlay);
    }),

    escalationContacts: () => exclusive(async () => readOverlay().escalationContacts.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "sv"))),
    createEscalationContact: (body: EscalationContactWrite) => exclusive(async () => {
      const overlay = readOverlay();
      const name = body.name?.trim() ?? "";
      const contact = body.contact?.trim() ?? "";
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      if (!contact) invalid("Skriv en kontaktuppgift", { contact: "Obligatoriskt" });
      const stamp = new Date().toISOString();
      const notes = body.notes?.trim();
      const row: EscalationContact = {
        id: crypto.randomUUID(),
        name,
        area: body.area?.trim() || "Teknik",
        contact,
        ...(notes ? { notes } : {}),
        sortOrder: body.sortOrder ?? overlay.escalationContacts.reduce((max, item) => Math.max(max, item.sortOrder), -1) + 1,
        createdAt: stamp,
        updatedAt: stamp,
      };
      overlay.escalationContacts.push(row);
      writeOverlay(overlay);
      return row;
    }),
    patchEscalationContact: (id, body) => exclusive(async () => {
      const overlay = readOverlay();
      const row = overlay.escalationContacts.find((item) => item.id === id);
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
      row.updatedAt = new Date().toISOString();
      writeOverlay(overlay);
      return row;
    }),
    deleteEscalationContact: (id) => exclusive(async () => {
      const overlay = readOverlay();
      const before = overlay.escalationContacts.length;
      overlay.escalationContacts = overlay.escalationContacts.filter((row) => row.id !== id);
      if (overlay.escalationContacts.length === before) missing("Kontakten");
      writeOverlay(overlay);
    }),
  };
}

const SESSION_KINDS = new Set<CoachingSessionKind>(["coaching", "qa", "praise", "development"]);

function writeRemoteSession(overlay: Overlay, body: CoachingSessionWrite): CoachingSession {
  if (!body.employeeId) invalid("Välj en agent", { employeeId: "Obligatoriskt" });
  if (!body.kind || !SESSION_KINDS.has(body.kind)) invalid("Välj typ", { kind: "Ogiltig typ" });
  const notes = body.notes?.trim() ?? "";
  if (!notes) invalid("Skriv en anteckning", { notes: "Obligatoriskt" });
  const stamp = new Date().toISOString();
  const session: CoachingSession = {
    id: crypto.randomUUID(),
    employeeId: body.employeeId,
    date: body.date ?? stockholmToday(),
    kind: body.kind,
    caseId: normalizeCaseId(body.caseId),
    score: body.score ?? null,
    rubric: normalizeRubric(body.rubric),
    notes,
    actionItems: body.actionItems?.trim() || null,
    followUpReminderId: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  overlay.coachingSessions.push(session);
  if (session.kind === "coaching") bumpExtra(overlay, session.employeeId);
  return session;
}

function applyRemoteSession(session: CoachingSession, body: CoachingSessionWrite) {
  if (body.kind) session.kind = body.kind;
  if (body.date) session.date = body.date;
  if (body.caseId !== undefined) session.caseId = normalizeCaseId(body.caseId);
  if (body.score !== undefined) session.score = body.score;
  if (body.rubric !== undefined) session.rubric = normalizeRubric(body.rubric);
  if (body.notes !== undefined) {
    const notes = body.notes.trim();
    if (!notes) invalid("Skriv en anteckning", { notes: "Obligatoriskt" });
    session.notes = notes;
  }
  if (body.actionItems !== undefined) session.actionItems = body.actionItems?.trim() || null;
  session.updatedAt = new Date().toISOString();
}

function attachRemoteFollowUp(overlay: Overlay, session: CoachingSession): FollowUp {
  if (session.followUpReminderId) {
    const existing = overlay.followUps.find((row) => row.id === session.followUpReminderId);
    if (existing) return existing;
  }
  if (!session.actionItems?.trim()) invalid("Skriv åtgärder för att skapa en uppföljning", { actionItems: "Obligatoriskt" });
  const stamp = new Date().toISOString();
  const followUp: FollowUp = {
    id: crypto.randomUUID(),
    title: coachingFollowUpTitle(session),
    remindAt: stockholmDateTime(stockholmToday(), "00:00").toISOString(),
    allDay: true,
    employeeId: session.employeeId,
    workAreaId: null,
    repeat: "none",
    tag: "callback",
    caseId: session.caseId ?? null,
    done: false,
    completedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  overlay.followUps.push(followUp);
  session.followUpReminderId = followUp.id;
  session.updatedAt = stamp;
  return followUp;
}

function writeRemoteKpi(overlay: Overlay, body: KpiEntryWrite): KpiEntry {
  requireArea(overlay, body.workAreaId);
  const stamp = new Date().toISOString();
  const row: KpiEntry = {
    id: crypto.randomUUID(),
    date: body.date ?? stockholmToday(),
    employeeId: body.employeeId ?? null,
    workAreaId: body.workAreaId ?? null,
    csat: body.csat ?? null,
    fcr: body.fcr ?? null,
    ahtSeconds: body.ahtSeconds ?? null,
    volume: body.volume ?? null,
    notes: body.notes?.trim() || null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  if (row.csat == null && row.fcr == null && row.ahtSeconds == null) invalid("Ange minst ett KPI-värde", { csat: "Obligatoriskt" });
  overlay.kpiEntries.push(row);
  return row;
}

function applyRemoteKpi(overlay: Overlay, row: KpiEntry, body: KpiEntryWrite) {
  if (body.date) row.date = body.date;
  if (body.employeeId !== undefined) row.employeeId = body.employeeId;
  if (body.workAreaId !== undefined) {
    requireArea(overlay, body.workAreaId);
    row.workAreaId = body.workAreaId;
  }
  if (body.csat !== undefined) row.csat = body.csat;
  if (body.fcr !== undefined) row.fcr = body.fcr;
  if (body.ahtSeconds !== undefined) row.ahtSeconds = body.ahtSeconds;
  if (body.volume !== undefined) row.volume = body.volume;
  if (body.notes !== undefined) row.notes = body.notes?.trim() || null;
  if (row.csat == null && row.fcr == null && row.ahtSeconds == null) invalid("Ange minst ett KPI-värde", { csat: "Obligatoriskt" });
  row.updatedAt = new Date().toISOString();
}
