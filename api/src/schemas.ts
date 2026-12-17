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
export const AmountMinor = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
  .meta({ description: "Amount in minor units (öre), positive integer" });
const LimitMinor = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
  .meta({ description: "Budget limit in minor units (öre)" });
const BoolQuery = z.enum(["true", "false"]).transform((v) => v === "true");
const text = (max: number) => z.string().max(max);

export const TaskStatus = z.enum(["todo", "in_progress", "done"]);
export const TaskPriority = z.enum(["low", "normal", "high"]);
export const TxnKind = z.enum(["income", "expense"]);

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
  currency: z.string(), timezone: z.string(), createdAt: ts,
}).meta({ id: "User" });
export const UserResponse = z.object({ user: User }).meta({ id: "UserResponse" });

// ---------- employees ----------
export const Employee = z.object({
  id: Uuid, name: z.string(), roleTitle: z.string().nullable(), phone: z.string().nullable(),
  email: z.string().nullable(), active: z.boolean(), startedOn: z.string().nullable(),
  createdAt: ts, updatedAt: ts,
}).meta({ id: "Employee" });
export const EmployeeCreate = z.object({
  name: z.string().trim().min(1).max(200),
  roleTitle: text(200).nullable().optional(),
  phone: text(50).nullable().optional(),
  email: z.email().max(320).nullable().optional(),
  startedOn: DateStr.nullable().optional(),
}).meta({ id: "EmployeeCreate" });
export const EmployeePatch = EmployeeCreate.partial().meta({ id: "EmployeeUpdate" });
export const EmployeeListQuery = PageQuery.extend({ active: BoolQuery.optional() });

// ---------- shifts ----------
export const Shift = z.object({
  id: Uuid, employeeId: Uuid, startsAt: ts, endsAt: ts, location: z.string().nullable(), note: z.string().nullable(),
}).meta({ id: "Shift" });
export const ShiftCreate = z.object({
  employeeId: Uuid, startsAt: DateTime, endsAt: DateTime,
  location: text(200).nullable().optional(), note: text(2000).nullable().optional(),
}).meta({ id: "ShiftCreate" });
export const ShiftPatch = ShiftCreate.partial().meta({ id: "ShiftUpdate" });
export const ShiftListQuery = PageQuery.extend({ from: RangeBound.optional(), to: RangeBound.optional(), employeeId: Uuid.optional() });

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
  pinned: z.boolean(), createdAt: ts, updatedAt: ts,
}).meta({ id: "Note" });
export const NoteCreate = z.object({
  body: z.string().min(1).max(50000),
  title: text(300).nullable().optional(),
  employeeId: Uuid.nullable().optional(),
  taskId: Uuid.nullable().optional(),
  pinned: z.boolean().optional(),
}).meta({ id: "NoteCreate", description: "A note may link to an employee OR a task, never both." });
export const NotePatch = NoteCreate.partial().meta({ id: "NoteUpdate" });
export const NoteListQuery = PageQuery.extend({
  employeeId: Uuid.optional(), taskId: Uuid.optional(),
  q: z.string().max(200).optional().meta({ description: "Case-insensitive search in title and body" }),
  pinned: BoolQuery.optional(),
});

export const EmployeeDetailFull = Employee.extend({
  upcomingShifts: z.array(Shift),
  openTasks: z.array(Task),
  latestNotes: z.array(Note),
}).meta({ id: "EmployeeDetail" });

// ---------- money ----------
export const Category = z.object({
  id: Uuid, name: z.string(), kind: TxnKind, color: z.string().nullable(), icon: z.string().nullable(), archived: z.boolean(),
}).meta({ id: "Category" });
export const CategoryCreate = z.object({
  name: z.string().trim().min(1).max(100), kind: TxnKind,
  color: text(30).nullable().optional(), icon: text(50).nullable().optional(),
}).meta({ id: "CategoryCreate" });
export const CategoryPatch = CategoryCreate.partial().extend({ archived: z.boolean().optional() }).meta({ id: "CategoryUpdate" });
export const CategoryListQuery = PageQuery.extend({ kind: TxnKind.optional(), archived: BoolQuery.optional() });

export const Transaction = z.object({
  id: Uuid, categoryId: Uuid.nullable(), kind: TxnKind, amountMinor: z.number().int(), occurredOn: z.string(),
  description: z.string().nullable(), source: z.string(), externalRef: z.string().nullable(), createdAt: ts,
}).meta({ id: "Transaction" });
export const TransactionCreate = z.object({
  kind: TxnKind, amountMinor: AmountMinor, occurredOn: DateStr,
  categoryId: Uuid.nullable().optional(), description: text(1000).nullable().optional(),
}).meta({ id: "TransactionCreate" });
export const TransactionPatch = TransactionCreate.partial().meta({ id: "TransactionUpdate" });
export const TransactionListQuery = PageQuery.extend({
  from: DateStr.optional(), to: DateStr.optional(), categoryId: Uuid.optional(), kind: TxnKind.optional(),
});

export const Budget = z.object({
  id: Uuid, categoryId: Uuid, month: z.string().meta({ description: "YYYY-MM" }), limitMinor: z.number().int(),
}).meta({ id: "Budget" });
export const BudgetPut = z.object({ month: MonthStr, categoryId: Uuid, limitMinor: LimitMinor }).meta({ id: "BudgetUpsert" });
export const BudgetListQuery = PageQuery.extend({ month: MonthStr.optional() });

export const SummaryQuery = z.object({ month: MonthStr.optional().meta({ description: "Defaults to the current month in Europe/Stockholm" }) });
export const Summary = z.object({
  month: z.string(),
  income: z.number().int(), expenses: z.number().int(), net: z.number().int(),
  byCategory: z.array(z.object({
    categoryId: Uuid.nullable().meta({ description: "null = uncategorised expenses" }),
    spent: z.number().int(), limit: z.number().int().nullable(), remaining: z.number().int().nullable(),
  })),
  daily: z.array(z.object({ date: z.string(), spent: z.number().int() })),
}).meta({ id: "Summary" });

// ---------- today ----------
export const TodayQuery = z.object({ date: DateStr.optional().meta({ description: "Defaults to today in Europe/Stockholm" }) });
export const Today = z.object({
  date: z.string(),
  tasksDue: z.array(Task),
  overdueTasks: z.array(Task),
  events: z.array(Event),
  shifts: z.array(Shift),
  spentToday: z.number().int().meta({ description: "Expenses on this date, öre" }),
  monthBudgetSummary: z.object({
    month: z.string(),
    income: z.number().int(), expenses: z.number().int(), net: z.number().int(),
    totalLimit: z.number().int().meta({ description: "Sum of budget limits for the month" }),
    budgetedSpent: z.number().int().meta({ description: "Expenses in categories that have a budget this month" }),
    remaining: z.number().int().meta({ description: "totalLimit - budgetedSpent" }),
  }),
}).meta({ id: "Today" });

export const listOf = (item: z.ZodType, id: string) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() }).meta({ id });

// ---------- shift templates ----------
export const TimeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Förväntade HH:MM eller HH:MM:SS")
  .meta({ description: "Local time of day, HH:MM or HH:MM:SS (Europe/Stockholm)", example: "07:00" });
export const ShiftTemplate = z.object({
  id: Uuid, name: z.string(), startTime: z.string(), endTime: z.string(),
  overnight: z.boolean().meta({ description: "true when endTime <= startTime, i.e. the shift ends the next day" }),
  location: z.string().nullable(), createdAt: ts,
}).meta({ id: "ShiftTemplate" });
export const ShiftTemplateCreate = z.object({
  name: z.string().trim().min(1).max(100),
  startTime: TimeStr,
  endTime: TimeStr.meta({ description: "Earlier than or equal to startTime = the shift runs past midnight" }),
  location: text(200).nullable().optional(),
}).meta({ id: "ShiftTemplateCreate" });
export const ShiftTemplatePatch = ShiftTemplateCreate.partial().meta({ id: "ShiftTemplateUpdate" });
