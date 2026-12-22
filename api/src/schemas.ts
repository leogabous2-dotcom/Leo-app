import { z } from "zod";

// Swedish validation messages (custom messages below override these).
z.config(z.locales.sv());

// ---------- primitives ----------
export const Uuid = z.uuid().meta({ description: "UUID" });
export const BirthdayStr = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/, "Förväntade MM-DD")
  .refine((v) => { const m = +v.slice(0, 2), d = +v.slice(3); return d <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!; }, "Ogiltigt datum")
  .meta({ description: "Birthday, MM-DD", example: "03-14" });
export const DateStr = z.iso.date().meta({ description: "Calendar date, YYYY-MM-DD", example: "2026-12-16" });
export const MonthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Förväntade ÅÅÅÅ-MM")
  .meta({ description: "Month, YYYY-MM", example: "2026-12" });
export const DateTime = z.iso.datetime({ offset: true })
  .meta({ description: "ISO 8601 timestamp with offset (stored as UTC)", example: "2026-12-16T08:00:00Z" });
/** Range bound: a timestamp, or a date meaning that day in Europe/Stockholm. */
export const RangeBound = z.union([DateTime, DateStr])
  .meta({ description: "ISO 8601 timestamp, or YYYY-MM-DD (interpreted in Europe/Stockholm)" });
const BoolQuery = z.enum(["true", "false"]).transform((v) => v === "true");
const text = (max: number) => z.string().max(max);

export const TaskStatus = z.enum(["todo", "in_progress", "done"]);
export const TaskPriority = z.enum(["low", "normal", "high"]);
export const ItemTag = z.enum(["general", "escalation", "callback", "one_on_one", "coaching", "feedback", "absence", "handover"])
  .meta({ description: "Shared tag for notes and reminders/follow-ups" });
export const ReminderRepeat = z.enum(["none", "daily", "weekly", "biweekly", "monthly"]);
export const AbsenceKind = z.enum(["sick", "vab", "vacation", "leave", "late", "other"]);

export const IdParams = z.object({ id: Uuid });
export const PageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50).meta({ description: "Page size, 1-200 (default 50)" }),
  cursor: z.string().optional().meta({ description: "Opaque cursor from the previous page's nextCursor" }),
});

// ---------- errors ----------
export const ErrorResponse = z.object({
  error: z.object({
    code: z.string().meta({ example: "validation_error" }),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
  }),
}).meta({ id: "Error" });

const ts = z.string().meta({ description: "ISO 8601 UTC timestamp" });
const tsN = ts.nullable();

// ---------- auth ----------
export const LoginBody = z.object({ email: z.email().max(320), password: z.string().min(1).max(1024) }).meta({ id: "LoginRequest" });
export const User = z.object({
  id: Uuid, email: z.string(), name: z.string(), role: z.enum(["owner", "employee"]),
  timezone: z.string(), createdAt: ts,
}).meta({ id: "User" });
export const UserResponse = z.object({ user: User }).meta({ id: "UserResponse" });

// ---------- employees ----------
export const Employee = z.object({
  id: Uuid, name: z.string(), roleTitle: z.string().nullable(), phone: z.string().nullable(),
  email: z.string().nullable(), active: z.boolean(), startedOn: z.string().nullable(),
  birthday: z.string().nullable().meta({ description: "Birthday, MM-DD" }),
  startDate: z.string().nullable().meta({ description: "Employment start date, YYYY-MM-DD (work anniversaries)" }),
  skillLevels: z.array(z.lazy(() => SkillLevelEntry)).meta({ description: "Skill level per work area; workAreaIds lists the same areas" }),
  languageLevels: z.array(z.lazy(() => LanguageLevelEntry)),
  workAreaIds: z.array(Uuid).meta({ description: "Work areas the employee is trained on / assigned to" }),
  lastOneOnOneOn: z.string().nullable().meta({ description: "Stockholm date of the last 1:1, or null if never" }),
  oneOnOneIntervalDays: z.number().int().nullable().meta({ description: "Days between 1:1s; null means the default 14" }),
  daysSinceLastOneOnOne: z.number().int().nullable().meta({ description: "Days since lastOneOnOneOn (Stockholm), null if never" }),
  oneOnOneOverdue: z.boolean().meta({ description: "true if never had a 1:1 or daysSinceLastOneOnOne >= (oneOnOneIntervalDays ?? 14)" }),
  createdAt: ts, updatedAt: ts,
}).meta({ id: "Employee" });
export const EmployeeCreate = z.object({
  name: z.string().trim().min(1).max(200),
  roleTitle: text(200).nullable().optional(),
  phone: text(50).nullable().optional(),
  email: z.email().max(320).nullable().optional(),
  startedOn: DateStr.nullable().optional(),
  birthday: BirthdayStr.nullable().optional(),
  startDate: DateStr.nullable().optional(),
  workAreaIds: z.array(Uuid).max(100).optional().meta({ description: "Replaces the employee's work areas. All must belong to you (else 422)" }),
  skillLevels: z.array(z.lazy(() => SkillLevelEntry)).max(200).optional().meta({ description: "Replaces the employee's work-area skill levels (and workAreaIds). Takes precedence over workAreaIds" }),
  languageLevels: z.array(z.lazy(() => LanguageLevelEntry)).max(50).optional().meta({ description: "Replaces the employee's languages" }),
  lastOneOnOneOn: DateStr.nullable().optional(),
  oneOnOneIntervalDays: z.number().int().min(1).max(3650).nullable().optional().meta({ description: "Default 14" }),
}).meta({ id: "EmployeeCreate" });
export const EmployeePatch = EmployeeCreate.partial().meta({ id: "EmployeeUpdate" });
export const EmployeeListQuery = PageQuery.extend({ active: BoolQuery.optional() });

// ---------- shifts ----------
export const Shift = z.object({
  id: Uuid, employeeId: Uuid, startsAt: ts, endsAt: ts, location: z.string().nullable(), note: z.string().nullable(),
  workAreaId: Uuid.nullable(),
}).meta({ id: "Shift" });
export const ShiftCreate = z.object({
  employeeId: Uuid, startsAt: DateTime, endsAt: DateTime,
  location: text(200).nullable().optional(), note: text(2000).nullable().optional(),
  workAreaId: Uuid.nullable().optional(),
}).meta({ id: "ShiftCreate" });
export const ShiftPatch = ShiftCreate.partial().meta({ id: "ShiftUpdate" });
export const ShiftListQuery = PageQuery.extend({ from: RangeBound.optional(), to: RangeBound.optional(), employeeId: Uuid.optional(), workAreaId: Uuid.optional() });

export const EmployeeDetail = Employee.extend({
  upcomingShifts: z.array(Shift),
}).meta({ id: "EmployeeDetail" }); // extended below once Task/Note exist

// ---------- tasks ----------
export const Task = z.object({
  id: Uuid, assigneeId: Uuid.nullable(), title: z.string(), description: z.string().nullable(),
  status: TaskStatus, priority: TaskPriority, dueAt: tsN, completedAt: tsN, createdAt: ts, updatedAt: ts,
}).meta({ id: "Task" });
export const TaskCreate = z.object({
  title: z.string().trim().min(1).max(300),
  description: text(10000).nullable().optional(),
  priority: TaskPriority.optional(),
  dueAt: z.union([DateTime, DateStr]).nullable().optional()
    .meta({ description: "ISO 8601 timestamp, or YYYY-MM-DD when allDay is true (stored as Stockholm midnight)" }),
  allDay: z.boolean().optional().meta({ description: "Default false. When true, dueAt must be YYYY-MM-DD" }),
  assigneeId: Uuid.nullable().optional(),
}).meta({ id: "TaskCreate" });
export const TaskPatch = TaskCreate.partial().extend({ status: TaskStatus.optional() }).meta({ id: "TaskUpdate" });
export const TaskListQuery = PageQuery.extend({
  status: TaskStatus.optional(),
  assigneeId: z.union([z.literal("me"), Uuid]).optional().meta({ description: "'me' = Leo's own (unassigned) tasks" }),
  dueFrom: RangeBound.optional(),
  dueTo: RangeBound.optional(),
});

// ---------- events ----------
export const Event = z.object({
  id: Uuid, title: z.string(), startsAt: ts, endsAt: tsN, location: z.string().nullable(), description: z.string().nullable(),
}).meta({ id: "Event" });
export const EventCreate = z.object({
  title: z.string().trim().min(1).max(300),
  startsAt: DateTime,
  endsAt: DateTime.nullable().optional(),
  location: text(200).nullable().optional(),
  description: text(10000).nullable().optional(),
}).meta({ id: "EventCreate" });
export const EventPatch = EventCreate.partial().meta({ id: "EventUpdate" });
export const EventListQuery = PageQuery.extend({ from: RangeBound.optional(), to: RangeBound.optional() });

// ---------- notes ----------
export const Note = z.object({
  id: Uuid, employeeId: Uuid.nullable(), taskId: Uuid.nullable(), title: z.string().nullable(), body: z.string(),
  pinned: z.boolean(), tag: ItemTag, createdAt: ts, updatedAt: ts,
}).meta({ id: "Note" });
export const NoteCreate = z.object({
  body: z.string().min(1).max(50000),
  title: text(300).nullable().optional(),
  employeeId: Uuid.nullable().optional(),
  taskId: Uuid.nullable().optional(),
  pinned: z.boolean().optional(),
  tag: ItemTag.optional(),
}).meta({ id: "NoteCreate", description: "A note may link to an employee OR a task, never both." });
export const NotePatch = NoteCreate.partial().meta({ id: "NoteUpdate" });
export const NoteListQuery = PageQuery.extend({
  employeeId: Uuid.optional(), taskId: Uuid.optional(),
  q: z.string().max(200).optional().meta({ description: "Case-insensitive search in title and body" }),
  pinned: BoolQuery.optional(),
  tag: ItemTag.optional(),
});

export const EmployeeDetailFull = Employee.extend({
  upcomingShifts: z.array(Shift),
  openTasks: z.array(Task),
  latestNotes: z.array(Note),
  upcomingReminders: z.array(z.lazy(() => Reminder)),
  workAreas: z.array(z.lazy(() => WorkAreaBrief)),
  recentAbsences: z.array(z.lazy(() => Absence)).meta({ description: "Latest 10 absences, newest first" }),
}).meta({ id: "EmployeeDetail" });

// ---------- today ----------
export const TodayQuery = z.object({ date: DateStr.optional().meta({ description: "Defaults to today in Europe/Stockholm" }) });
export const Today = z.object({
  date: z.string(),
  tasksDue: z.array(Task),
  overdueTasks: z.array(Task),
  events: z.array(Event),
  shifts: z.array(Shift),
  remindersDue: z.array(z.lazy(() => Reminder)).meta({ description: "Undone reminders on this Stockholm day" }),
  overdueReminders: z.array(z.lazy(() => Reminder)).meta({ description: "Undone reminders before this Stockholm day" }),
  workAreaStaffing: z.array(z.lazy(() => WorkAreaStaffing)),
  absencesToday: z.array(z.lazy(() => AbsenceWithEmployee)),
  checklists: z.array(z.lazy(() => Checklist)),
  handoverSummary: z.lazy(() => HandoverSummary),
  upcomingBirthdays: z.array(z.lazy(() => UpcomingBirthday)).meta({ description: "Active employees with a birthday within 0-14 days from this date" }),
  upcomingAnniversaries: z.array(z.lazy(() => UpcomingAnniversary)).meta({ description: "Active employees with a work anniversary (startDate, at least 1 year) within 0-14 days" }),
  activeIncidents: z.array(z.lazy(() => Incident)).meta({ description: "Unresolved incidents (Driftstörning banner), newest start first" }),
  vipReminders: z.array(z.lazy(() => Reminder)).meta({ description: "Open VIP follow-ups, regardless of due date, by remindAt" }),
  breaks: z.array(z.lazy(() => BreakSlot)).meta({ description: "Break/lunch slots on this date" }),
  breakDips: z.array(z.lazy(() => BreakDip)).meta({ description: "Periods when breaks drop a work area below minStaff" }),
  inboxCount: z.number().int().meta({ description: "Quick captures waiting in the inbox (Inkorg)" }),
  teamPulseToday: z.lazy(() => TeamPulse).nullable().meta({ description: "Team-puls for this date, or null" }),
}).meta({ id: "Today" });

// ---------- work areas (arbetsområden) ----------
export const WorkArea = z.object({
  id: Uuid, name: z.string(), color: z.string().nullable(), minStaff: z.number().int(), sortOrder: z.number().int(),
  archived: z.boolean(), createdAt: ts,
}).meta({ id: "WorkArea" });
export const WorkAreaBrief = z.object({ id: Uuid, name: z.string(), color: z.string().nullable() }).meta({ id: "WorkAreaBrief" });
export const WorkAreaCreate = z.object({
  name: z.string().trim().min(1).max(100),
  color: text(50).nullable().optional(),
  minStaff: z.number().int().min(0).max(1000).optional(),
  sortOrder: z.number().int().min(-100000).max(100000).optional(),
}).meta({ id: "WorkAreaCreate" });
export const WorkAreaPatch = WorkAreaCreate.partial().extend({ archived: z.boolean().optional() }).meta({ id: "WorkAreaUpdate" });
export const WorkAreaListQuery = z.object({
  includeArchived: BoolQuery.optional().meta({ description: "Default false: archived areas are hidden" }),
});
export const WorkAreaStaffing = z.object({
  id: Uuid, name: z.string(), color: z.string().nullable(), minStaff: z.number().int(),
  assignedCount: z.number().int().meta({ description: "Distinct employees with a shift in this area on this day" }),
  understaffed: z.boolean().meta({ description: "assignedCount < minStaff" }),
  shifts: z.array(z.object({
    id: Uuid, employeeId: Uuid, employeeName: z.string(), startsAt: ts, endsAt: ts,
    absent: z.boolean().meta({ description: "Employee has an absence (other than 'late') on this date" }),
  })),
}).meta({ id: "WorkAreaStaffing", description: "assignedCount = distinct employees with a shift in this area who are not absent" });

// ---------- absences ----------
export const Absence = z.object({
  id: Uuid, employeeId: Uuid, kind: AbsenceKind, startsOn: z.string(), endsOn: z.string(), note: z.string().nullable(), createdAt: ts,
}).meta({ id: "Absence" });
export const AbsenceWithEmployee = Absence.extend({ employeeName: z.string() }).meta({ id: "AbsenceWithEmployee" });
const absenceRange = { startsOn: DateStr, endsOn: DateStr };
export const AbsenceCreate = z.object({
  employeeId: Uuid, kind: AbsenceKind, ...absenceRange, note: text(2000).nullable().optional(),
}).refine((b) => b.endsOn >= b.startsOn, { message: "Slutdatum får inte vara före startdatum", path: ["endsOn"] })
  .meta({ id: "AbsenceCreate" });
export const AbsencePatch = z.object({
  employeeId: Uuid.optional(), kind: AbsenceKind.optional(), startsOn: DateStr.optional(), endsOn: DateStr.optional(),
  note: text(2000).nullable().optional(),
}).meta({ id: "AbsenceUpdate" });
export const AbsenceListQuery = PageQuery.extend({ employeeId: Uuid.optional(), from: DateStr.optional(), to: DateStr.optional() });

// ---------- checklists ----------
export const ChecklistItem = z.object({
  id: Uuid, checklistId: Uuid, label: z.string(), sortOrder: z.number().int(), active: z.boolean(),
  completed: z.boolean().optional().meta({ description: "Present when listed for a date" }),
}).meta({ id: "ChecklistItem" });
export const Checklist = z.object({
  id: Uuid, name: z.string(), sortOrder: z.number().int(), archived: z.boolean(), createdAt: ts,
  items: z.array(ChecklistItem),
}).meta({ id: "Checklist" });
const ItemInput = z.object({ label: z.string().trim().min(1).max(300), sortOrder: z.number().int().optional() });
export const ChecklistCreate = z.object({
  name: z.string().trim().min(1).max(100), sortOrder: z.number().int().optional(), items: z.array(ItemInput).max(100).optional(),
}).meta({ id: "ChecklistCreate" });
export const ChecklistPatch = z.object({
  name: z.string().trim().min(1).max(100).optional(), sortOrder: z.number().int().optional(), archived: z.boolean().optional(),
}).meta({ id: "ChecklistUpdate" });
export const ChecklistListQuery = z.object({
  date: DateStr.optional().meta({ description: "Defaults to today in Europe/Stockholm" }),
  includeArchived: BoolQuery.optional(),
});
export const ChecklistItemCreate = ItemInput.meta({ id: "ChecklistItemCreate" });
export const ChecklistItemPatch = z.object({
  label: z.string().trim().min(1).max(300).optional(), sortOrder: z.number().int().optional(), active: z.boolean().optional(),
}).meta({ id: "ChecklistItemUpdate" });
export const ChecklistCompletionPut = z.object({ itemId: Uuid, date: DateStr, completed: z.boolean() }).meta({ id: "ChecklistCompletion" });
export const ChecklistCompletionResult = z.object({ itemId: Uuid, date: z.string(), completed: z.boolean() }).meta({ id: "ChecklistCompletionResult" });

export const HandoverSummary = z.object({
  date: z.string(),
  understaffedAreas: z.array(z.string()),
  absences: z.array(z.object({ employeeName: z.string(), kind: AbsenceKind })),
  openEscalations: z.array(z.object({ id: Uuid, title: z.string(), caseId: z.string().nullable(), remindAt: ts })),
  incidents: z.array(z.lazy(() => Incident)).meta({ description: "Active incidents plus incidents resolved on this date" }),
  vipCases: z.array(z.object({ id: Uuid, title: z.string(), caseId: z.string().nullable(), remindAt: ts })),
  text: z.string().meta({ description: "Swedish plain-text summary, ready to paste into Slack/Teams" }),
}).meta({ id: "HandoverSummary" });

export const listOf = (item: z.ZodType, id: string) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() }).meta({ id });

// ---------- shift templates ----------
export const TimeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Förväntade HH:MM eller HH:MM:SS")
  .meta({ description: "Local time of day, HH:MM or HH:MM:SS (Europe/Stockholm)", example: "07:00" });
export const ShiftTemplate = z.object({
  id: Uuid, name: z.string(), startTime: z.string(), endTime: z.string(),
  overnight: z.boolean().meta({ description: "true when endTime <= startTime, i.e. the shift ends the next day" }),
  location: z.string().nullable(), workAreaId: Uuid.nullable(), createdAt: ts,
}).meta({ id: "ShiftTemplate" });
export const ShiftTemplateCreate = z.object({
  name: z.string().trim().min(1).max(100),
  startTime: TimeStr,
  endTime: TimeStr.meta({ description: "Earlier than or equal to startTime = the shift runs past midnight" }),
  location: text(200).nullable().optional(),
  workAreaId: Uuid.nullable().optional(),
}).meta({ id: "ShiftTemplateCreate" });
export const ShiftTemplatePatch = ShiftTemplateCreate.partial().meta({ id: "ShiftTemplateUpdate" });

// ---------- reminders / follow-ups ----------
export const Reminder = z.object({
  id: Uuid, employeeId: Uuid.nullable(), title: z.string(), note: z.string().nullable(), remindAt: ts,
  done: z.boolean(), repeat: ReminderRepeat, tag: ItemTag, caseId: z.string().nullable(), vip: z.boolean(), completedAt: tsN, createdAt: ts, updatedAt: ts,
}).meta({ id: "Reminder" });
export const ReminderWithNext = Reminder.extend({
  nextReminder: z.lazy(() => Reminder).nullable().meta({ description: "Next occurrence created when a repeating reminder was completed, otherwise null" }),
}).meta({ id: "ReminderWithNext" });
export const ReminderSnooze = z.object({
  until: DateTime.optional(),
  preset: z.enum(["1h", "tomorrow_9", "next_week"]).optional()
    .meta({ description: "1h = now + 1 hour; tomorrow_9 = next calendar day 09:00 Stockholm; next_week = today + 7 days 09:00 Stockholm" }),
}).refine((b) => (b.until === undefined) !== (b.preset === undefined), "Ange antingen until eller preset")
  .meta({ id: "ReminderSnooze", description: "Exactly one of until or preset" });
export const ReminderCreate = z.object({
  title: z.string().trim().min(1).max(300),
  note: text(10000).nullable().optional(),
  remindAt: DateTime,
  employeeId: Uuid.nullable().optional(),
  repeat: ReminderRepeat.optional(),
  tag: ItemTag.optional(),
  caseId: text(100).nullable().optional(),
  vip: z.boolean().optional().meta({ description: "VIP-bevakning (pinned). Default false" }),
}).meta({ id: "ReminderCreate" });
export const ReminderPatch = ReminderCreate.partial().extend({ done: z.boolean().optional() }).meta({ id: "ReminderUpdate" });
export const ReminderListQuery = PageQuery.extend({
  done: BoolQuery.optional(),
  employeeId: Uuid.optional(),
  tag: ItemTag.optional(),
  caseId: z.string().max(100).optional().meta({ description: "Exact case ID" }),
  vip: BoolQuery.optional(),
  q: z.string().max(200).optional().meta({ description: "Case-insensitive search in title, note and caseId" }),
  from: RangeBound.optional(),
  to: RangeBound.optional(),
});

// ---------- Release 2 Drop A ----------
export const UpcomingBirthday = z.object({
  employeeId: Uuid, employeeName: z.string(), birthday: z.string(), date: z.string(), daysUntil: z.number().int(), isToday: z.boolean(),
}).meta({ id: "UpcomingBirthday" });
export const UpcomingAnniversary = z.object({
  employeeId: Uuid, employeeName: z.string(), startDate: z.string(), date: z.string(), years: z.number().int(), daysUntil: z.number().int(), isToday: z.boolean(),
}).meta({ id: "UpcomingAnniversary" });

export const ResponseTemplate = z.object({
  id: Uuid, title: z.string(), category: z.string(), body: z.string(), usageCount: z.number().int(), lastUsedAt: tsN,
  sortOrder: z.number().int(), createdAt: ts, updatedAt: ts,
}).meta({ id: "ResponseTemplate" });
export const ResponseTemplateCreate = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().min(1).max(20000),
  category: z.string().trim().min(1).max(100).optional(),
  sortOrder: z.number().int().optional(),
}).meta({ id: "ResponseTemplateCreate" });
export const ResponseTemplatePatch = ResponseTemplateCreate.partial().meta({ id: "ResponseTemplateUpdate" });
export const ResponseTemplateListQuery = z.object({
  category: z.string().max(100).optional(),
  q: z.string().max(200).optional().meta({ description: "Case-insensitive search in title, body and category" }),
});

export const SearchQuery = z.object({
  q: z.string().max(200).optional().default(""),
  limit: z.coerce.number().int().min(1).max(50).default(20).meta({ description: "Max hits per entity type, 1-50 (default 20)" }),
});
export const SearchResult = z.object({
  query: z.string(), totalCount: z.number().int(),
  employees: z.array(Employee), tasks: z.array(Task), reminders: z.array(Reminder), notes: z.array(Note),
  templates: z.array(ResponseTemplate), workAreas: z.array(z.lazy(() => WorkArea)),
  coachingSessions: z.array(z.lazy(() => CoachingSession)),
  incidents: z.array(z.lazy(() => Incident)),
  contactTrends: z.array(z.lazy(() => ContactTrend)),
  escalationContacts: z.array(z.lazy(() => EscalationContact)),
  quickCaptures: z.array(z.lazy(() => QuickCapture)),
}).meta({ id: "SearchResult" });

export const CalendarExportQuery = z.object({
  include: z.string().max(100).optional().meta({ description: "Comma-separated subset of reminders, shifts, birthdays (default reminders)" }),
  from: DateStr.optional(), to: DateStr.optional(),
});

// ---------- Release 2 Drop B ----------
export const CoachingSession = z.object({
  id: Uuid, employeeId: Uuid, sessionDate: z.string(), caseId: z.string().nullable(), workAreaId: Uuid.nullable(),
  qaScore: z.number().int().nullable(), summary: z.string(), strengths: z.string().nullable(), actionItems: z.string().nullable(),
  createdAt: ts, updatedAt: ts,
}).meta({ id: "CoachingSession" });
export const CoachingSessionCreate = z.object({
  employeeId: Uuid,
  sessionDate: DateStr,
  caseId: text(100).nullable().optional(),
  workAreaId: Uuid.nullable().optional(),
  qaScore: z.number().int().min(0).max(100).nullable().optional().meta({ description: "QA score 0-100" }),
  summary: z.string().trim().min(1).max(10000),
  strengths: text(10000).nullable().optional(),
  actionItems: text(10000).nullable().optional(),
}).meta({ id: "CoachingSessionCreate" });
export const CoachingSessionPatch = CoachingSessionCreate.partial().meta({ id: "CoachingSessionUpdate" });
export const CoachingListQuery = z.object({
  employeeId: Uuid.optional(), from: DateStr.optional(), to: DateStr.optional(),
});

const pct = (d: string) => z.number().min(0).max(100).nullable().optional().meta({ description: d + ", 0-100" });
export const KpiEntry = z.object({
  id: Uuid, entryDate: z.string(), employeeId: Uuid.nullable(), workAreaId: Uuid.nullable(),
  csat: z.number().nullable(), ahtSeconds: z.number().int().nullable(), fcrPercent: z.number().nullable(), volume: z.number().int().nullable(),
  notes: z.string().nullable(), createdAt: ts, updatedAt: ts,
}).meta({ id: "KpiEntry" });
export const KpiEntryCreate = z.object({
  entryDate: DateStr,
  employeeId: Uuid.nullable().optional().meta({ description: "Agent; null or omitted = team-wide KPI" }),
  workAreaId: Uuid.nullable().optional(),
  csat: pct("CSAT"),
  ahtSeconds: z.number().int().min(0).max(86400).nullable().optional().meta({ description: "Average handling time in seconds" }),
  fcrPercent: pct("First contact resolution percent"),
  volume: z.number().int().min(0).max(10000000).nullable().optional(),
  notes: text(10000).nullable().optional(),
}).meta({ id: "KpiEntryCreate" });
export const KpiEntryPatch = KpiEntryCreate.partial().meta({ id: "KpiEntryUpdate" });
export const KpiListQuery = z.object({
  employeeId: Uuid.optional(), workAreaId: Uuid.optional(), from: DateStr.optional(), to: DateStr.optional(),
  scope: z.enum(["team", "agent"]).optional().meta({ description: "team = only entries without employeeId; agent = only entries with employeeId" }),
});
export const KpiSummaryQuery = z.object({
  days: z.coerce.number().int().min(1).max(366).default(7).meta({ description: "Window length in days ending on 'to' (default 7)" }),
  to: DateStr.optional().meta({ description: "Last day of the current window (default today in Europe/Stockholm)" }),
  employeeId: Uuid.optional(), workAreaId: Uuid.optional(),
  scope: z.enum(["team", "agent"]).optional(),
});
const KpiMetric = z.object({
  current: z.number().nullable(), previous: z.number().nullable(), delta: z.number().nullable()
    .meta({ description: "current - previous; null if either window has no data" }),
});
export const KpiSummary = z.object({
  days: z.number().int(),
  current: z.object({ from: z.string(), to: z.string(), count: z.number().int() }),
  previous: z.object({ from: z.string(), to: z.string(), count: z.number().int() }),
  csat: KpiMetric, ahtSeconds: KpiMetric, fcrPercent: KpiMetric, volume: KpiMetric,
  volumeTotal: z.object({ current: z.number().int(), previous: z.number().int() }),
}).meta({ id: "KpiSummary" });

export const OnboardingItem = z.object({
  id: Uuid, employeeId: Uuid, title: z.string(), category: z.string(), dueDayOffset: z.number().int().nullable(),
  completed: z.boolean(), completedAt: tsN, sortOrder: z.number().int(), createdAt: ts, updatedAt: ts,
}).meta({ id: "OnboardingItem" });
export const OnboardingList = z.object({
  items: z.array(OnboardingItem), completedCount: z.number().int(), totalCount: z.number().int(), percentComplete: z.number().int(),
}).meta({ id: "OnboardingList" });
export const OnboardingItemCreate = z.object({
  title: z.string().trim().min(1).max(300),
  category: z.string().trim().min(1).max(100).optional(),
  dueDayOffset: z.number().int().min(0).max(3650).nullable().optional().meta({ description: "Days after the employee's start date when due" }),
  sortOrder: z.number().int().optional(),
}).meta({ id: "OnboardingItemCreate" });
export const OnboardingItemPatch = OnboardingItemCreate.partial().extend({
  completed: z.boolean().optional().meta({ description: "true stamps completedAt (if not already set); false clears it" }),
}).meta({ id: "OnboardingItemUpdate" });
export const OnboardingSeedResult = OnboardingList.extend({ seeded: z.number().int() }).meta({ id: "OnboardingSeedResult" });
export const ItemIdParams = z.object({ itemId: Uuid });

// ---------- Drop 3A ----------
export const SkillLevel = z.enum(["certified", "training"]).meta({ description: "Certifierad | Under upplärning" });
export const SkillLevelEntry = z.object({ workAreaId: Uuid, level: SkillLevel }).meta({ id: "SkillLevelEntry" });
export const LanguageLevelEntry = z.object({
  language: z.string().trim().min(1).max(50).meta({ description: "e.g. SV, EN" }), level: SkillLevel,
}).meta({ id: "LanguageLevelEntry" });

export const BreakKind = z.enum(["break", "lunch"]).meta({ description: "Rast | Lunch" });
const HmStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Förväntade HH:MM").meta({ description: "Local time HH:MM (Europe/Stockholm)", example: "12:00" });
export const BreakSlot = z.object({
  id: Uuid, employeeId: Uuid, date: z.string(), kind: BreakKind, startsAt: z.string(), endsAt: z.string(),
  workAreaId: Uuid.nullable().meta({ description: "Defaults to the employee's shift area that day" }),
  employeeName: z.string().optional(), createdAt: ts, updatedAt: ts,
}).meta({ id: "BreakSlot" });
export const BreakSlotCreate = z.object({
  employeeId: Uuid,
  date: DateStr,
  kind: BreakKind.optional(),
  startsAt: HmStr,
  endsAt: HmStr.meta({ description: "Must be after startsAt" }),
  workAreaId: Uuid.nullable().optional().meta({ description: "Omitted = the area of the employee's shift on that date; null = no area" }),
}).refine((b) => b.endsAt > b.startsAt, { message: "Sluttiden måste vara efter starttiden", path: ["endsAt"] })
  .meta({ id: "BreakSlotCreate" });
export const BreakSlotPatch = z.object({
  employeeId: Uuid.optional(), date: DateStr.optional(), kind: BreakKind.optional(), startsAt: HmStr.optional(), endsAt: HmStr.optional(),
  workAreaId: Uuid.nullable().optional(),
}).meta({ id: "BreakSlotUpdate" });
export const BreakListQuery = z.object({
  date: DateStr.optional(), from: DateStr.optional(), to: DateStr.optional(), employeeId: Uuid.optional(), workAreaId: Uuid.optional(),
});
export const BreakDip = z.object({
  workAreaId: Uuid, workAreaName: z.string(), startsAt: z.string(), endsAt: z.string(),
  availableCount: z.number().int(), minStaff: z.number().int(),
}).meta({ id: "BreakDip" });

export const Incident = z.object({
  id: Uuid, title: z.string(), startedAt: ts, resolvedAt: tsN.meta({ description: "null = active" }),
  workAreaIds: z.array(Uuid), workaround: z.string(), ticketId: z.string().nullable(),
  active: z.boolean(), durationMinutes: z.number().int().nullable().meta({ description: "Minutes from start to resolution (resolved) " }),
  teamUpdateText: z.string().meta({ description: "Swedish team update, ready to copy" }),
  createdAt: ts, updatedAt: ts,
}).meta({ id: "Incident" });
export const IncidentCreate = z.object({
  title: z.string().trim().min(1).max(300),
  startedAt: DateTime.optional().meta({ description: "Defaults to now" }),
  resolvedAt: DateTime.nullable().optional(),
  workAreaIds: z.array(Uuid).max(100).optional().meta({ description: "Affected work areas (Påverkar)" }),
  workaround: text(10000).optional(),
  ticketId: text(100).nullable().optional(),
}).meta({ id: "IncidentCreate" });
export const IncidentPatch = IncidentCreate.partial().meta({ id: "IncidentUpdate" });
export const IncidentResolve = z.object({ resolvedAt: DateTime.optional().meta({ description: "Defaults to now" }) }).meta({ id: "IncidentResolve" });
export const IncidentListQuery = z.object({
  status: z.enum(["active", "resolved", "all"]).optional().meta({ description: "Default all" }),
  from: RangeBound.optional().meta({ description: "Incidents started at or after" }),
  to: RangeBound.optional().meta({ description: "Incidents started at or before" }),
  workAreaId: Uuid.optional(),
});

export const SkillsMatrixQuery = z.object({
  workAreaId: Uuid.optional().meta({ description: "Limit columns to one work area" }),
  certifiedOnly: BoolQuery.optional().meta({ description: "Only include employees certified on at least one (shown) work area" }),
  includeInactive: BoolQuery.optional(),
});
export const SkillsMatrix = z.object({
  workAreas: z.array(z.object({ id: Uuid, name: z.string(), color: z.string().nullable() })),
  languages: z.array(z.string()),
  employees: z.array(z.object({
    id: Uuid, name: z.string(), active: z.boolean(),
    skills: z.array(z.object({ workAreaId: Uuid, level: SkillLevel.nullable() })),
    languages: z.array(z.object({ language: z.string(), level: SkillLevel })),
  })),
}).meta({ id: "SkillsMatrix" });
export const EmployeeSkillsPut = z.object({
  skillLevels: z.array(SkillLevelEntry).max(200).optional(),
  languageLevels: z.array(LanguageLevelEntry).max(50).optional(),
}).meta({ id: "EmployeeSkillsUpdate" });

export const CoverageQuery = z.object({
  workAreaId: Uuid,
  date: DateStr.optional().meta({ description: "Defaults to today in Europe/Stockholm" }),
});
const CoverageCandidate = z.object({
  employeeId: Uuid, employeeName: z.string(), phone: z.string().nullable(), level: SkillLevel,
  currentWorkAreaId: Uuid.nullable(), currentWorkAreaName: z.string().nullable(),
  shiftStartsAt: tsN, shiftEndsAt: tsN,
});
export const CoverageSuggestions = z.object({
  date: z.string(),
  workArea: z.object({ id: Uuid, name: z.string(), minStaff: z.number().int() }),
  assignedCount: z.number().int(), understaffed: z.boolean(),
  absences: z.array(z.object({ employeeId: Uuid, employeeName: z.string(), kind: AbsenceKind })),
  availableToday: z.array(CoverageCandidate).meta({ description: "Lediga och utbildade idag: working today, not absent, not already on this area; certified first, then training" }),
  notScheduledToday: z.array(CoverageCandidate).meta({ description: "Kan området men jobbar inte idag: certified, active, no shift that day" }),
}).meta({ id: "CoverageSuggestions" });

// ---------- Drop 3B ----------
export const DateParams = z.object({ date: DateStr });

export const TeamPulseMood = z.enum(["calm", "normal", "busy"]).meta({ description: "Lugnt | Normalt | Hektiskt" });
export const TeamPulse = z.object({
  id: Uuid, date: z.string(), mood: TeamPulseMood, note: z.string().nullable(), updatedAt: ts,
}).meta({ id: "TeamPulse" });
export const TeamPulsePut = z.object({
  mood: TeamPulseMood,
  note: text(500).nullable().optional().meta({ description: "Kort notering (valfritt). Omitted keeps the existing note on update" }),
}).meta({ id: "TeamPulsePut" });
export const TeamPulseListQuery = z.object({ from: DateStr.optional(), to: DateStr.optional() });

export const ContactTrend = z.object({
  id: Uuid, label: z.string(), workAreaId: Uuid.nullable(), archived: z.boolean(), sortOrder: z.number().int(),
  createdAt: ts, updatedAt: ts,
}).meta({ id: "ContactTrend" });
export const ContactTrendWeekItem = ContactTrend.extend({
  count: z.number().int(), previousCount: z.number().int(), delta: z.number().int().meta({ description: "count - previousCount (mot förra veckan)" }),
}).meta({ id: "ContactTrendWeekItem" });
export const ContactTrendWeek = z.object({
  weekStart: z.string(), previousWeekStart: z.string(), isoWeek: z.number().int(), isoYear: z.number().int(),
  items: z.array(ContactTrendWeekItem), total: z.number().int(),
}).meta({ id: "ContactTrendWeek" });
export const ContactTrendCreate = z.object({
  label: z.string().trim().min(1).max(200),
  workAreaId: Uuid.nullable().optional(),
  sortOrder: z.number().int().optional(),
}).meta({ id: "ContactTrendCreate" });
export const ContactTrendPatch = ContactTrendCreate.partial().extend({ archived: z.boolean().optional() }).meta({ id: "ContactTrendUpdate" });
export const ContactTrendListQuery = z.object({
  weekStart: DateStr.optional().meta({ description: "Any date in the ISO week (normalised to its Monday); default current week" }),
  includeArchived: BoolQuery.optional(),
});
export const ContactTrendIncrement = z.object({
  weekStart: DateStr.optional().meta({ description: "Any date in the ISO week; default current week" }),
  delta: z.number().int().min(-1000).max(1000).optional().meta({ description: "Default +1; negative corrects. Count never goes below 0" }),
}).meta({ id: "ContactTrendIncrement" });
export const ContactTrendReset = z.object({
  weekStart: DateStr.optional().meta({ description: "Any date in the ISO week; default current week" }),
}).meta({ id: "ContactTrendReset" });
export const ContactTrendTopQuery = z.object({
  weekStart: DateStr.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(3),
});

export const EscalationContact = z.object({
  id: Uuid, name: z.string(), area: z.string(), contact: z.string(), notes: z.string().nullable(), sortOrder: z.number().int(),
  createdAt: ts, updatedAt: ts,
}).meta({ id: "EscalationContact" });
export const EscalationContactCreate = z.object({
  name: z.string().trim().min(1).max(200),
  area: z.string().trim().min(1).max(100).meta({ description: "Teknik | Faktura | Logistik | Akut | custom" }),
  contact: z.string().trim().min(1).max(500).meta({ description: "Phone, e-mail or channel" }),
  notes: text(5000).nullable().optional(),
  sortOrder: z.number().int().optional(),
}).meta({ id: "EscalationContactCreate" });
export const EscalationContactPatch = EscalationContactCreate.partial().meta({ id: "EscalationContactUpdate" });
export const EscalationContactListQuery = z.object({
  q: z.string().max(200).optional().meta({ description: "Case-insensitive search in name, area, contact and notes" }),
  area: z.string().max(100).optional(),
});

export const QuickCaptureStatus = z.enum(["inbox", "converted", "dismissed"]);
export const QuickCapture = z.object({
  id: Uuid, text: z.string(), createdAt: ts, status: QuickCaptureStatus,
  convertedTo: z.object({ type: z.enum(["reminder", "task", "note"]), id: Uuid }).nullable(),
}).meta({ id: "QuickCapture" });
export const QuickCaptureCreate = z.object({ text: z.string().trim().min(1).max(5000) }).meta({ id: "QuickCaptureCreate" });
export const QuickCapturePatch = z.object({
  text: z.string().trim().min(1).max(5000).optional(),
  status: z.enum(["inbox", "dismissed"]).optional().meta({ description: "dismissed = Avfärda; inbox = Ångra" }),
}).meta({ id: "QuickCaptureUpdate" });
export const QuickCaptureListQuery = z.object({ status: z.union([QuickCaptureStatus, z.literal("all")]).optional().meta({ description: "Default inbox" }) });
export const QuickCaptureConvert = z.object({
  type: z.enum(["reminder", "task", "note"]),
  id: Uuid.optional().meta({ description: "Link an existing reminder/task/note that was created from this capture" }),
  remindAt: DateTime.optional().meta({ description: "reminder only; default tomorrow 09:00 Stockholm" }),
  employeeId: Uuid.nullable().optional(),
  dueAt: DateTime.optional().meta({ description: "task only" }),
}).meta({ id: "QuickCaptureConvert" });

export const WeeklyReportQuery = z.object({
  weekStart: DateStr.optional().meta({ description: "Any date in the ISO week; default current week" }),
  date: DateStr.optional().meta({ description: "Alias for weekStart" }),
});
export const WeeklyReport = z.object({
  weekStart: z.string(), weekEnd: z.string(), isoWeek: z.number().int(), isoYear: z.number().int(),
  absences: z.object({ total: z.number().int(), byKind: z.record(z.string(), z.number().int()) }),
  escalations: z.object({ opened: z.number().int(), open: z.number().int() }),
  followUps: z.object({ completed: z.number().int(), open: z.number().int(), overdue: z.number().int() }),
  oneOnOnes: z.object({ completed: z.number().int(), waiting: z.array(z.object({ employeeId: Uuid, employeeName: z.string() })) }),
  coachingSessions: z.number().int(),
  kpis: z.object({
    csat: z.object({ current: z.number().nullable(), previous: z.number().nullable(), delta: z.number().nullable() }),
    fcrPercent: z.object({ current: z.number().nullable(), previous: z.number().nullable(), delta: z.number().nullable() }),
    ahtSeconds: z.object({ current: z.number().nullable(), previous: z.number().nullable(), delta: z.number().nullable() }),
  }),
  incidents: z.array(z.object({ id: Uuid, title: z.string(), startedAt: ts, resolvedAt: tsN, durationMinutes: z.number().int() })),
  contactTrends: z.array(z.object({ id: Uuid, label: z.string(), count: z.number().int() })),
  teamPulse: z.object({ calm: z.number().int(), normal: z.number().int(), busy: z.number().int() }),
  summaryText: z.string().meta({ description: "Swedish weekly report, ready to copy" }),
}).meta({ id: "WeeklyReport" });
