import { z } from "zod";

// Swedish validation messages (custom messages below override these).
z.config(z.locales.sv());

// ---------- primitives ----------
export const Uuid = z.uuid().meta({ description: "UUID" });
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
  workAreaIds: z.array(Uuid).max(100).optional().meta({ description: "Replaces the employee's work areas. All must belong to you (else 422)" }),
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
  done: z.boolean(), repeat: ReminderRepeat, tag: ItemTag, caseId: z.string().nullable(), completedAt: tsN, createdAt: ts, updatedAt: ts,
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
}).meta({ id: "ReminderCreate" });
export const ReminderPatch = ReminderCreate.partial().extend({ done: z.boolean().optional() }).meta({ id: "ReminderUpdate" });
export const ReminderListQuery = PageQuery.extend({
  done: BoolQuery.optional(),
  employeeId: Uuid.optional(),
  tag: ItemTag.optional(),
  caseId: z.string().max(100).optional().meta({ description: "Exact case ID" }),
  q: z.string().max(200).optional().meta({ description: "Case-insensitive search in title, note and caseId" }),
  from: RangeBound.optional(),
  to: RangeBound.optional(),
});
