import { ApiError } from "./errors";
import type {
  Budget, CalEvent, Category, Employee, EmployeeDetail, EmployeeWrite, Note, NoteWrite, Shift, ShiftTemplate,
  ShiftWrite, Summary, Task, TaskPriority, TaskStatus, TaskWrite, Today, Transaction, TransactionWrite, TxKind, User,
} from "./types";
import { addDays, addMonths, localDate, stockholmDateTime, stockholmMonth, stockholmToday } from "../lib/time";

export const LOCAL_STORAGE_KEY = "leo.local.v1";

/** Same names as api/src/db/seed-data.ts. Seeded once, on the first local load. */
const DEFAULT_CATEGORIES: { name: string; kind: TxKind }[] = [
  { name: "Mat", kind: "expense" },
  { name: "Restaurang", kind: "expense" },
  { name: "Transport", kind: "expense" },
  { name: "Boende", kind: "expense" },
  { name: "Hälsa", kind: "expense" },
  { name: "Nöje", kind: "expense" },
  { name: "Övrigt", kind: "expense" },
  { name: "Lön", kind: "income" },
];

/** Day shifts plus an overnight preset (end <= start, shown as 22:00–06:00 +1). */
const DEFAULT_TEMPLATES: { name: string; startTime: string; endTime: string }[] = [
  { name: "Morgon", startTime: "07:00", endTime: "15:00" },
  { name: "Eftermiddag", startTime: "15:00", endTime: "23:00" },
  { name: "Natt", startTime: "22:00", endTime: "06:00" },
];

const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type Db = {
  version: 1;
  user: User;
  employees: Employee[];
  shifts: Shift[];
  tasks: Task[];
  notes: Note[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  templates: ShiftTemplate[];
  events: CalEvent[];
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

function assertDateOnly(v: string, field: string): string {
  if (!DATE_ONLY.test(v)) invalid("Förväntade ÅÅÅÅ-MM-DD", { [field]: "Förväntade ÅÅÅÅ-MM-DD" });
  const [y, m, d] = v.split("-").map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) {
    invalid("Förväntade ÅÅÅÅ-MM-DD", { [field]: "Ogiltigt datum" });
  }
  return v;
}

function assertMonth(v: string): string {
  if (!MONTH.test(v)) invalid("Förväntade ÅÅÅÅ-MM", { month: "Förväntade ÅÅÅÅ-MM" });
  return v;
}

function normTime(v: string, field: string): string {
  if (!TIME.test(v)) invalid("Förväntade HH:MM eller HH:MM:SS", { [field]: "Förväntade HH:MM eller HH:MM:SS" });
  return v.length === 5 ? `${v}:00` : v;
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

/** Dates are Stockholm midnights; timestamps are exclusive of the next millisecond, matching the API. */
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

function monthBounds(month: string): { start: string; next: string; days: string[] } {
  const start = `${month}-01`;
  const next = `${addMonths(month, 1)}-01`;
  const days: string[] = [];
  for (let d = start; d < next; d = addDays(d, 1)) days.push(d);
  return { start, next, days };
}

/**
 * Month summary in the API's shape. Budgets do not roll over: only rows for this
 * YYYY-MM count, and unspent room is not added to the next month.
 */
function monthSummary(db: Db, month: string): Summary {
  const { start, next, days } = monthBounds(month);
  let income = 0;
  let expenses = 0;
  for (const tx of db.transactions) {
    if (tx.occurredOn < start || tx.occurredOn >= next) continue;
    if (tx.kind === "income") income += tx.amountMinor;
    else expenses += tx.amountMinor;
  }

  const monthBudgets = db.budgets.filter((b) => b.month === month);
  const limitByCategory = new Map<string, number>();
  for (const b of monthBudgets) limitByCategory.set(b.categoryId, (limitByCategory.get(b.categoryId) ?? 0) + b.limitMinor);

  const spentByCategory = new Map<string, number>();
  let uncategorized = 0;
  for (const tx of db.transactions) {
    if (tx.kind !== "expense" || tx.occurredOn < start || tx.occurredOn >= next) continue;
    if (!tx.categoryId) uncategorized += tx.amountMinor;
    else spentByCategory.set(tx.categoryId, (spentByCategory.get(tx.categoryId) ?? 0) + tx.amountMinor);
  }

  const byCategory: Summary["byCategory"] = db.categories
    .filter((c) => c.kind === "expense")
    .map((c) => {
      const spent = spentByCategory.get(c.id) ?? 0;
      const limit = limitByCategory.has(c.id) ? limitByCategory.get(c.id)! : null;
      return { c, spent, limit };
    })
    .filter((row) => !row.c.archived || row.spent > 0 || row.limit != null)
    .sort((a, b) => cmp(a.c.name.toLowerCase(), b.c.name.toLowerCase()) || cmp(a.c.id, b.c.id))
    .map((row) => ({
      categoryId: row.c.id,
      spent: row.spent,
      limit: row.limit,
      remaining: row.limit == null ? null : row.limit - row.spent,
    }));
  if (uncategorized > 0) byCategory.push({ categoryId: null, spent: uncategorized, limit: null, remaining: null });

  const byDay = new Map<string, number>();
  for (const tx of db.transactions) {
    if (tx.kind !== "expense" || tx.occurredOn < start || tx.occurredOn >= next) continue;
    byDay.set(tx.occurredOn, (byDay.get(tx.occurredOn) ?? 0) + tx.amountMinor);
  }

  return {
    month,
    income,
    expenses,
    net: income - expenses,
    byCategory,
    daily: days.map((date) => ({ date, spent: byDay.get(date) ?? 0 })),
  };
}

function monthBudgetSummary(db: Db, month: string): Today["monthBudgetSummary"] {
  const summary = monthSummary(db, month);
  const { start, next } = monthBounds(month);
  const ids = new Set(db.budgets.filter((b) => b.month === month).map((b) => b.categoryId));
  const totalLimit = db.budgets.filter((b) => b.month === month).reduce((sum, b) => sum + b.limitMinor, 0);
  let budgetedSpent = 0;
  for (const tx of db.transactions) {
    if (tx.kind !== "expense" || !tx.categoryId || !ids.has(tx.categoryId)) continue;
    if (tx.occurredOn < start || tx.occurredOn >= next) continue;
    budgetedSpent += tx.amountMinor;
  }
  return {
    month,
    income: summary.income,
    expenses: summary.expenses,
    net: summary.net,
    totalLimit,
    budgetedSpent,
    remaining: totalLimit - budgetedSpent,
  };
}

function buildToday(db: Db, date: string): Today {
  const start = stockholmDateTime(date, "00:00").getTime();
  const end = stockholmDateTime(addDays(date, 1), "00:00").getTime();
  const open = db.tasks.filter((t) => t.status !== "done" && t.dueAt);
  const byDue = (a: Task, b: Task) => cmp(a.dueAt ?? "", b.dueAt ?? "") || cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id);
  const tasksDue = open.filter((t) => {
    const ms = new Date(t.dueAt!).getTime();
    return ms >= start && ms < end;
  }).sort(byDue);
  const overdueTasks = open.filter((t) => new Date(t.dueAt!).getTime() < start).sort(byDue);
  const events = db.events.filter((ev) => {
    const starts = new Date(ev.startsAt).getTime();
    if (!(starts < end)) return false;
    if (ev.endsAt) return new Date(ev.endsAt).getTime() > start;
    return starts >= start;
  }).sort((a, b) => cmp(a.startsAt, b.startsAt) || cmp(a.id, b.id));
  const shifts = db.shifts.filter((s) => new Date(s.startsAt).getTime() < end && new Date(s.endsAt).getTime() > start)
    .sort((a, b) => cmp(a.startsAt, b.startsAt) || cmp(a.id, b.id));
  const spentToday = db.transactions
    .filter((tx) => tx.kind === "expense" && tx.occurredOn === date)
    .reduce((sum, tx) => sum + tx.amountMinor, 0);
  return {
    date,
    tasksDue,
    overdueTasks,
    events,
    shifts,
    spentToday,
    monthBudgetSummary: monthBudgetSummary(db, date.slice(0, 7)),
  };
}

function resolveDue(
  b: { dueAt?: string | null; allDay?: boolean },
  existing?: { dueAt: string | null; allDay: boolean },
): { dueAt?: string | null; allDay?: boolean } {
  const allDay = b.allDay ?? existing?.allDay ?? false;
  if (b.dueAt === null) return { dueAt: null, ...(b.allDay !== undefined ? { allDay } : {}) };
  if (b.dueAt !== undefined) {
    if (allDay) {
      if (!DATE_ONLY.test(b.dueAt)) invalid("dueAt måste vara ÅÅÅÅ-MM-DD när allDay är true", { dueAt: "Förväntade ÅÅÅÅ-MM-DD" });
      return { dueAt: midnightIso(b.dueAt), allDay: true };
    }
    if (DATE_ONLY.test(b.dueAt)) invalid("dueAt måste vara en tidsstämpel om inte allDay är true", { dueAt: "Förväntade en ISO 8601-tidsstämpel" });
    return { dueAt: instantIso(b.dueAt, "dueAt"), allDay: false };
  }
  if (b.allDay !== undefined && existing) {
    if (!existing.dueAt) return { allDay };
    if (allDay) return { allDay: true, dueAt: midnightIso(localDate(new Date(existing.dueAt))) };
    return { allDay: false };
  }
  return b.allDay !== undefined ? { allDay } : {};
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function reqString(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

function nullableString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function reqBool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}

function asArray(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw new Error("array");
  return v;
}

/** Accepts an export of this store. Rejects anything that is not version 1. */
export function parseBackup(raw: unknown): Db {
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.user)) throw new Error("backup");
  const user = raw.user;
  const role = user.role === "owner" || user.role === "employee" ? user.role : undefined;
  const idStr = reqString(user.id);
  const email = reqString(user.email);
  const name = reqString(user.name);
  if (!idStr || !email || !name || !role) throw new Error("user");
  const db: Db = {
    version: 1,
    user: {
      id: idStr,
      email,
      name,
      role,
      currency: typeof user.currency === "string" && user.currency ? user.currency : "SEK",
      timezone: typeof user.timezone === "string" && user.timezone ? user.timezone : "Europe/Stockholm",
      createdAt: typeof user.createdAt === "string" ? user.createdAt : nowIso(),
    },
    employees: asArray(raw.employees).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.name !== "string" || typeof row.active !== "boolean") throw new Error("employee");
      return {
        id: row.id as string,
        name: row.name,
        roleTitle: nullableString(row.roleTitle),
        phone: nullableString(row.phone),
        email: nullableString(row.email),
        active: row.active,
        startedOn: nullableString(row.startedOn),
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
      };
    }),
    shifts: asArray(raw.shifts).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || !reqString(row.employeeId) || !reqString(row.startsAt) || !reqString(row.endsAt)) throw new Error("shift");
      return {
        id: row.id as string,
        employeeId: row.employeeId as string,
        startsAt: row.startsAt as string,
        endsAt: row.endsAt as string,
        location: nullableString(row.location),
        note: nullableString(row.note),
      };
    }),
    tasks: asArray(raw.tasks).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.title !== "string" || reqBool(row.allDay) === undefined) throw new Error("task");
      const status: TaskStatus = row.status === "todo" || row.status === "in_progress" || row.status === "done" ? row.status : "todo";
      const priority: TaskPriority = row.priority === "low" || row.priority === "normal" || row.priority === "high" ? row.priority : "normal";
      return {
        id: row.id as string,
        assigneeId: reqString(row.assigneeId) ?? null,
        title: row.title,
        description: nullableString(row.description),
        status,
        priority,
        dueAt: typeof row.dueAt === "string" ? row.dueAt : null,
        allDay: row.allDay as boolean,
        completedAt: typeof row.completedAt === "string" ? row.completedAt : null,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
      };
    }),
    notes: asArray(raw.notes).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.body !== "string") throw new Error("note");
      return {
        id: row.id as string,
        employeeId: reqString(row.employeeId) ?? null,
        taskId: reqString(row.taskId) ?? null,
        title: nullableString(row.title),
        body: row.body,
        pinned: row.pinned === true,
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : nowIso(),
      };
    }),
    categories: asArray(raw.categories).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.name !== "string" || (row.kind !== "income" && row.kind !== "expense")) throw new Error("category");
      return {
        id: row.id as string,
        name: row.name,
        kind: row.kind,
        color: nullableString(row.color),
        icon: nullableString(row.icon),
        archived: row.archived === true,
      };
    }),
    transactions: asArray(raw.transactions).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || (row.kind !== "income" && row.kind !== "expense")) throw new Error("transaction");
      if (typeof row.amountMinor !== "number" || !Number.isSafeInteger(row.amountMinor) || typeof row.occurredOn !== "string") throw new Error("transaction");
      return {
        id: row.id as string,
        categoryId: reqString(row.categoryId) ?? null,
        kind: row.kind,
        amountMinor: row.amountMinor,
        occurredOn: row.occurredOn,
        description: nullableString(row.description),
        source: typeof row.source === "string" && row.source ? row.source : "manual",
        externalRef: nullableString(row.externalRef),
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      };
    }),
    budgets: asArray(raw.budgets).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || !reqString(row.categoryId) || typeof row.month !== "string") throw new Error("budget");
      if (typeof row.limitMinor !== "number" || !Number.isSafeInteger(row.limitMinor)) throw new Error("budget");
      return { id: row.id as string, categoryId: row.categoryId as string, month: row.month.slice(0, 7), limitMinor: row.limitMinor };
    }),
    templates: asArray(raw.templates).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.name !== "string" || typeof row.startTime !== "string" || typeof row.endTime !== "string") throw new Error("template");
      return templateOut({
        id: row.id as string,
        name: row.name,
        startTime: row.startTime,
        endTime: row.endTime,
        overnight: false,
        location: nullableString(row.location),
        createdAt: typeof row.createdAt === "string" ? row.createdAt : nowIso(),
      });
    }),
    events: raw.events === undefined ? [] : asArray(raw.events).map((row) => {
      if (!isRecord(row) || !reqString(row.id) || typeof row.title !== "string" || typeof row.startsAt !== "string") throw new Error("event");
      return {
        id: row.id as string,
        title: row.title,
        startsAt: row.startsAt,
        endsAt: typeof row.endsAt === "string" ? row.endsAt : null,
        location: nullableString(row.location),
        description: nullableString(row.description),
      };
    }),
  };
  return db;
}

export function createLocalApi(storage?: KeyValueStorage) {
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
    const db: Db = {
      version: 1,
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
      shifts: [],
      tasks: [],
      notes: [],
      categories: DEFAULT_CATEGORIES.map((c) => ({ id: id(), name: c.name, kind: c.kind, color: null, icon: null, archived: false })),
      transactions: [],
      budgets: [],
      templates: DEFAULT_TEMPLATES.map((t) => templateOut({
        id: id(),
        name: t.name,
        startTime: normTime(t.startTime, "startTime"),
        endTime: normTime(t.endTime, "endTime"),
        overnight: false,
        location: null,
        createdAt: stamp,
      })),
      events: [],
    };
    return db;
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
    } catch {
      throw new ApiError("Kunde inte läsa datan på enheten.", 500, "storage_corrupt");
    }
  }

  // Serialise read-modify-write so parallel saves (for example twelve budget months) cannot clobber each other.
  let chain: Promise<unknown> = Promise.resolve();
  function exclusive<T>(fn: () => T): Promise<T> {
    const run = chain.then(() => fn());
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  function requireEmployee(db: Db, employeeId: string | null | undefined, field = "employeeId") {
    if (!employeeId) return;
    if (!db.employees.some((e) => e.id === employeeId)) invalid("Okänd anställd", { [field]: "Den anställda hittades inte" });
  }

  function requireTask(db: Db, taskId: string | null | undefined) {
    if (!taskId) return;
    if (!db.tasks.some((t) => t.id === taskId)) invalid("Okänd uppgift", { taskId: "Uppgiften hittades inte" });
  }

  function categoryById(db: Db, categoryId: string): Category {
    const cat = db.categories.find((c) => c.id === categoryId);
    if (!cat) invalid("Okänd kategori", { categoryId: "Kategorin hittades inte" });
    return cat;
  }

  function assertKind(cat: Category, kind: TxKind) {
    if (cat.kind !== kind) {
      invalid(
        `Kategorin är en ${cat.kind === "income" ? "inkomst" : "utgift"}skategori och kan inte användas för den här transaktionen`,
        { categoryId: "Kategorins typ stämmer inte med transaktionens typ" },
        "category_kind_mismatch",
      );
    }
  }

  function assertNoOverlap(db: Db, employeeId: string, startsAt: string, endsAt: string, excludeId?: string) {
    const start = new Date(startsAt).getTime();
    const end = new Date(endsAt).getTime();
    const hit = db.shifts.some((s) => s.employeeId === employeeId && s.id !== excludeId
      && new Date(s.startsAt).getTime() < end && new Date(s.endsAt).getTime() > start);
    if (hit) conflict("Skiftet överlappar ett annat skift för den anställda", "shift_overlap");
  }

  function cleanEmail(v: string | null | undefined): string | null | undefined {
    if (v === undefined) return undefined;
    if (v === null || v.trim() === "") return null;
    const email = v.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("Ogiltig e-postadress", { email: "Ogiltig e-postadress" });
    return email;
  }

  function sortEmployees(rows: Employee[]): Employee[] {
    return rows.slice().sort((a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.id, b.id));
  }

  function sortTasks(rows: Task[]): Task[] {
    return rows.slice().sort((a, b) => {
      if (a.dueAt == null && b.dueAt != null) return 1;
      if (a.dueAt != null && b.dueAt == null) return -1;
      if (a.dueAt && b.dueAt) {
        const c = cmp(a.dueAt, b.dueAt);
        if (c) return c;
      }
      return cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id);
    });
  }

  function sortNotes(rows: Note[]): Note[] {
    return rows.slice().sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return cmp(b.updatedAt, a.updatedAt) || cmp(b.id, a.id);
    });
  }

  const api = {
    me: () => exclusive(() => ({ user: read().user })),
    login: (_email: string, _password: string) => exclusive(() => ({ user: read().user })),
    logout: () => exclusive(() => undefined),
    logoutAll: () => exclusive(() => undefined),

    today: (date?: string) => exclusive(() => buildToday(read(), date ? assertDateOnly(date, "date") : stockholmToday())),

    tasks: () => exclusive(() => sortTasks(read().tasks)),
    createTask: (body: TaskWrite) => exclusive(() => {
      const db = read();
      const title = body.title?.trim() ?? "";
      if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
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
    patchTask: (taskId: string, body: TaskWrite) => exclusive(() => {
      const db = read();
      const existing = db.tasks.find((t) => t.id === taskId);
      if (!existing) missing("Uppgiften");
      if (body.assigneeId !== undefined) requireEmployee(db, body.assigneeId, "assigneeId");
      if (body.title !== undefined) {
        const title = body.title.trim();
        if (!title) invalid("Skriv en titel", { title: "Obligatoriskt" });
        existing.title = title;
      }
      if (body.description !== undefined) existing.description = body.description;
      if (body.priority !== undefined) existing.priority = body.priority;
      const due = resolveDue(body, existing);
      if (due.dueAt !== undefined) existing.dueAt = due.dueAt;
      if (due.allDay !== undefined) existing.allDay = due.allDay;
      if (body.assigneeId !== undefined) existing.assigneeId = body.assigneeId;
      if (body.status !== undefined) {
        const wasDone = existing.status === "done";
        existing.status = body.status;
        if (body.status === "done") existing.completedAt = wasDone ? existing.completedAt : nowIso();
        else existing.completedAt = null;
      }
      existing.updatedAt = nowIso();
      write(db);
      return existing;
    }),
    deleteTask: (taskId: string) => exclusive(() => {
      const db = read();
      const before = db.tasks.length;
      db.tasks = db.tasks.filter((t) => t.id !== taskId);
      if (db.tasks.length === before) missing("Uppgiften");
      db.notes = db.notes.filter((n) => n.taskId !== taskId);
      write(db);
    }),

    employees: (query?: { active?: "true" | "false" }) => exclusive(() => {
      const rows = read().employees.filter((e) => {
        if (query?.active === "true") return e.active;
        if (query?.active === "false") return !e.active;
        return true;
      });
      return sortEmployees(rows);
    }),
    employee: (employeeId: string) => exclusive(() => {
      const db = read();
      const employee = db.employees.find((e) => e.id === employeeId);
      if (!employee) missing("Den anställda");
      const now = Date.now();
      const upcomingShifts = db.shifts
        .filter((s) => s.employeeId === employeeId && new Date(s.endsAt).getTime() > now)
        .sort((a, b) => cmp(a.startsAt, b.startsAt) || cmp(a.id, b.id))
        .slice(0, 50);
      const openTasks = sortTasks(db.tasks.filter((t) => t.assigneeId === employeeId && t.status !== "done")).slice(0, 100);
      const latestNotes = sortNotes(db.notes.filter((n) => n.employeeId === employeeId)).slice(0, 20);
      const detail: EmployeeDetail = { ...employee, upcomingShifts, openTasks, latestNotes };
      return detail;
    }),
    createEmployee: (body: EmployeeWrite) => exclusive(() => {
      const db = read();
      const name = body.name?.trim() ?? "";
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      const stamp = nowIso();
      const employee: Employee = {
        id: id(),
        name,
        roleTitle: body.roleTitle?.trim() ? body.roleTitle.trim() : null,
        phone: body.phone?.trim() ? body.phone.trim() : null,
        email: cleanEmail(body.email) ?? null,
        active: true,
        startedOn: body.startedOn ? assertDateOnly(body.startedOn, "startedOn") : null,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.employees.push(employee);
      write(db);
      return employee;
    }),
    patchEmployee: (employeeId: string, body: EmployeeWrite) => exclusive(() => {
      const db = read();
      const existing = db.employees.find((e) => e.id === employeeId);
      if (!existing) missing("Den anställda");
      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
        existing.name = name;
      }
      if (body.roleTitle !== undefined) existing.roleTitle = body.roleTitle?.trim() ? body.roleTitle.trim() : null;
      if (body.phone !== undefined) existing.phone = body.phone?.trim() ? body.phone.trim() : null;
      if (body.email !== undefined) existing.email = cleanEmail(body.email) ?? null;
      if (body.startedOn !== undefined) existing.startedOn = body.startedOn ? assertDateOnly(body.startedOn, "startedOn") : null;
      existing.updatedAt = nowIso();
      write(db);
      return existing;
    }),
    archiveEmployee: (employeeId: string) => exclusive(() => setActive(read, write, employeeId, false)),
    restoreEmployee: (employeeId: string) => exclusive(() => setActive(read, write, employeeId, true)),

    shifts: (query: { from?: string; to?: string; employeeId?: string }) => exclusive(() => {
      const from = lowerBound(query.from);
      const to = upperBoundExclusive(query.to);
      return read().shifts.filter((s) => {
        if (query.employeeId && s.employeeId !== query.employeeId) return false;
        if (from !== undefined && !(new Date(s.endsAt).getTime() > from)) return false;
        if (to !== undefined && !(new Date(s.startsAt).getTime() < to)) return false;
        return true;
      }).sort((a, b) => cmp(a.startsAt, b.startsAt) || cmp(a.id, b.id));
    }),
    createShift: (body: ShiftWrite) => exclusive(() => {
      const db = read();
      if (!body.employeeId || !body.startsAt || !body.endsAt) invalid("Skiftet saknar tid eller anställd", { startsAt: "Obligatoriskt" });
      const startsAt = instantIso(body.startsAt, "startsAt");
      const endsAt = instantIso(body.endsAt, "endsAt");
      if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) invalid("endsAt måste vara efter startsAt", { endsAt: "Måste vara efter startsAt" });
      requireEmployee(db, body.employeeId);
      assertNoOverlap(db, body.employeeId, startsAt, endsAt);
      const shift: Shift = {
        id: id(),
        employeeId: body.employeeId,
        startsAt,
        endsAt,
        location: body.location ?? null,
        note: body.note ?? null,
      };
      db.shifts.push(shift);
      write(db);
      return shift;
    }),
    patchShift: (shiftId: string, body: ShiftWrite) => exclusive(() => {
      const db = read();
      const existing = db.shifts.find((s) => s.id === shiftId);
      if (!existing) missing("Skiftet");
      const employeeId = body.employeeId ?? existing.employeeId;
      const startsAt = body.startsAt ? instantIso(body.startsAt, "startsAt") : existing.startsAt;
      const endsAt = body.endsAt ? instantIso(body.endsAt, "endsAt") : existing.endsAt;
      if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) invalid("endsAt måste vara efter startsAt", { endsAt: "Måste vara efter startsAt" });
      if (body.employeeId) requireEmployee(db, body.employeeId);
      assertNoOverlap(db, employeeId, startsAt, endsAt, shiftId);
      existing.employeeId = employeeId;
      existing.startsAt = startsAt;
      existing.endsAt = endsAt;
      if (body.location !== undefined) existing.location = body.location;
      if (body.note !== undefined) existing.note = body.note;
      write(db);
      return existing;
    }),
    deleteShift: (shiftId: string) => exclusive(() => {
      const db = read();
      const before = db.shifts.length;
      db.shifts = db.shifts.filter((s) => s.id !== shiftId);
      if (db.shifts.length === before) missing("Skiftet");
      write(db);
    }),

    templates: () => exclusive(() => read().templates.map(templateOut).sort((a, b) => cmp(a.startTime, b.startTime) || cmp(a.name, b.name) || cmp(a.id, b.id))),
    createTemplate: (body: { name: string; startTime: string; endTime: string; location?: string | null }) => exclusive(() => {
      const db = read();
      const name = body.name.trim();
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      const row = templateOut({
        id: id(),
        name,
        startTime: normTime(body.startTime, "startTime"),
        endTime: normTime(body.endTime, "endTime"),
        overnight: false,
        location: body.location ?? null,
        createdAt: nowIso(),
      });
      db.templates.push(row);
      write(db);
      return row;
    }),
    patchTemplate: (templateId: string, body: { name?: string; startTime?: string; endTime?: string; location?: string | null }) => exclusive(() => {
      const db = read();
      const existing = db.templates.find((t) => t.id === templateId);
      if (!existing) missing("Skiftmallen");
      if (body.name !== undefined) {
        const name = body.name.trim();
        if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
        existing.name = name;
      }
      if (body.startTime !== undefined) existing.startTime = normTime(body.startTime, "startTime");
      if (body.endTime !== undefined) existing.endTime = normTime(body.endTime, "endTime");
      if (body.location !== undefined) existing.location = body.location;
      const next = templateOut(existing);
      Object.assign(existing, next);
      write(db);
      return next;
    }),
    deleteTemplate: (templateId: string) => exclusive(() => {
      const db = read();
      const before = db.templates.length;
      db.templates = db.templates.filter((t) => t.id !== templateId);
      if (db.templates.length === before) missing("Skiftmallen");
      write(db);
    }),

    notes: (query?: { q?: string; employeeId?: string; taskId?: string }) => exclusive(() => {
      const needle = query?.q?.toLocaleLowerCase("sv");
      return sortNotes(read().notes.filter((n) => {
        if (query?.employeeId && n.employeeId !== query.employeeId) return false;
        if (query?.taskId && n.taskId !== query.taskId) return false;
        if (!needle) return true;
        return (n.title ?? "").toLocaleLowerCase("sv").includes(needle) || n.body.toLocaleLowerCase("sv").includes(needle);
      }));
    }),
    createNote: (body: NoteWrite) => exclusive(() => {
      const db = read();
      const text = body.body ?? "";
      if (!text.trim()) invalid("Skriv en anteckning", { body: "Obligatoriskt" });
      if (body.employeeId && body.taskId) {
        invalid("En anteckning kan kopplas till en anställd eller en uppgift, inte båda", {
          employeeId: "Kan inte anges tillsammans med taskId",
          taskId: "Kan inte anges tillsammans med employeeId",
        }, "note_link_conflict");
      }
      requireEmployee(db, body.employeeId);
      requireTask(db, body.taskId);
      const stamp = nowIso();
      const note: Note = {
        id: id(),
        employeeId: body.employeeId ?? null,
        taskId: body.taskId ?? null,
        title: body.title ?? null,
        body: text,
        pinned: body.pinned ?? false,
        createdAt: stamp,
        updatedAt: stamp,
      };
      db.notes.push(note);
      write(db);
      return note;
    }),
    patchNote: (noteId: string, body: NoteWrite) => exclusive(() => {
      const db = read();
      const existing = db.notes.find((n) => n.id === noteId);
      if (!existing) missing("Anteckningen");
      const employeeId = body.employeeId !== undefined ? body.employeeId : existing.employeeId;
      const taskId = body.taskId !== undefined ? body.taskId : existing.taskId;
      if (employeeId && taskId) {
        invalid("En anteckning kan kopplas till en anställd eller en uppgift, inte båda", {
          employeeId: "Kan inte anges tillsammans med taskId",
          taskId: "Kan inte anges tillsammans med employeeId",
        }, "note_link_conflict");
      }
      if (body.employeeId) requireEmployee(db, body.employeeId);
      if (body.taskId) requireTask(db, body.taskId);
      if (body.body !== undefined) {
        if (!body.body.trim()) invalid("Skriv en anteckning", { body: "Obligatoriskt" });
        existing.body = body.body;
      }
      if (body.title !== undefined) existing.title = body.title;
      if (body.pinned !== undefined) existing.pinned = body.pinned;
      existing.employeeId = employeeId;
      existing.taskId = taskId;
      existing.updatedAt = nowIso();
      write(db);
      return existing;
    }),
    deleteNote: (noteId: string) => exclusive(() => {
      const db = read();
      const before = db.notes.length;
      db.notes = db.notes.filter((n) => n.id !== noteId);
      if (db.notes.length === before) missing("Anteckningen");
      write(db);
    }),

    categories: () => exclusive(() => read().categories.slice().sort((a, b) => cmp(a.kind, b.kind) || cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.id, b.id))),
    createCategory: (body: { name: string; kind: TxKind }) => exclusive(() => {
      const db = read();
      const name = body.name.trim();
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      if (body.kind !== "income" && body.kind !== "expense") invalid("Ogiltig kategori", { kind: "income eller expense" });
      if (db.categories.some((c) => c.kind === body.kind && c.name.toLowerCase() === name.toLowerCase())) {
        conflict("Det finns redan en kategori med det namnet och den typen", "category_exists");
      }
      const category: Category = { id: id(), name, kind: body.kind, color: null, icon: null, archived: false };
      db.categories.push(category);
      write(db);
      return category;
    }),
    patchCategory: (categoryId: string, body: { name?: string; kind?: TxKind; archived?: boolean }) => exclusive(() => {
      const db = read();
      const existing = db.categories.find((c) => c.id === categoryId);
      if (!existing) missing("Kategorin");
      if (body.kind !== undefined && body.kind !== existing.kind && db.transactions.some((tx) => tx.categoryId === categoryId)) {
        conflict("Det går inte att ändra typ på en kategori som har transaktioner", "category_in_use");
      }
      const name = body.name !== undefined ? body.name.trim() : existing.name;
      const kind = body.kind ?? existing.kind;
      if (!name) invalid("Skriv ett namn", { name: "Obligatoriskt" });
      if (db.categories.some((c) => c.id !== categoryId && c.kind === kind && c.name.toLowerCase() === name.toLowerCase())) {
        conflict("Det finns redan en kategori med det namnet och den typen", "category_exists");
      }
      existing.name = name;
      existing.kind = kind;
      if (body.archived !== undefined) existing.archived = body.archived;
      write(db);
      return existing;
    }),

    transactions: (query?: { from?: string; to?: string; categoryId?: string; kind?: TxKind }) => exclusive(() => {
      return read().transactions.filter((tx) => {
        if (query?.from && tx.occurredOn < query.from) return false;
        if (query?.to && tx.occurredOn > query.to) return false;
        if (query?.categoryId && tx.categoryId !== query.categoryId) return false;
        if (query?.kind && tx.kind !== query.kind) return false;
        return true;
      }).sort((a, b) => cmp(b.occurredOn, a.occurredOn) || cmp(b.createdAt, a.createdAt) || cmp(b.id, a.id));
    }),
    createTransaction: (body: TransactionWrite) => exclusive(() => {
      const db = read();
      if (body.kind !== "income" && body.kind !== "expense") invalid("Ogiltig transaktion", { kind: "income eller expense" });
      if (body.amountMinor == null || !Number.isSafeInteger(body.amountMinor) || body.amountMinor <= 0) {
        invalid("Beloppet måste vara ett positivt heltal i öre", { amountMinor: "Måste vara större än 0" });
      }
      if (!body.occurredOn) invalid("Välj ett datum", { occurredOn: "Obligatoriskt" });
      const occurredOn = assertDateOnly(body.occurredOn, "occurredOn");
      if (body.categoryId) assertKind(categoryById(db, body.categoryId), body.kind);
      const tx: Transaction = {
        id: id(),
        categoryId: body.categoryId ?? null,
        kind: body.kind,
        amountMinor: body.amountMinor,
        occurredOn,
        description: body.description ?? null,
        source: "manual",
        externalRef: null,
        createdAt: nowIso(),
      };
      db.transactions.push(tx);
      write(db);
      return tx;
    }),
    patchTransaction: (txId: string, body: TransactionWrite) => exclusive(() => {
      const db = read();
      const existing = db.transactions.find((tx) => tx.id === txId);
      if (!existing) missing("Transaktionen");
      const kind = body.kind ?? existing.kind;
      const categoryId = body.categoryId !== undefined ? body.categoryId : existing.categoryId;
      if (categoryId) assertKind(categoryById(db, categoryId), kind);
      existing.kind = kind;
      existing.categoryId = categoryId;
      if (body.amountMinor !== undefined) {
        if (!Number.isSafeInteger(body.amountMinor) || body.amountMinor <= 0) {
          invalid("Beloppet måste vara ett positivt heltal i öre", { amountMinor: "Måste vara större än 0" });
        }
        existing.amountMinor = body.amountMinor;
      }
      if (body.occurredOn !== undefined) existing.occurredOn = assertDateOnly(body.occurredOn, "occurredOn");
      if (body.description !== undefined) existing.description = body.description;
      write(db);
      return existing;
    }),
    deleteTransaction: (txId: string) => exclusive(() => {
      const db = read();
      const before = db.transactions.length;
      db.transactions = db.transactions.filter((tx) => tx.id !== txId);
      if (db.transactions.length === before) missing("Transaktionen");
      write(db);
    }),

    summary: (month?: string) => exclusive(() => monthSummary(read(), month ? assertMonth(month) : stockholmMonth())),
    putBudget: (body: { month: string; categoryId: string; limitMinor: number }) => exclusive(() => {
      const db = read();
      const month = assertMonth(body.month);
      const cat = categoryById(db, body.categoryId);
      if (cat.kind !== "expense") invalid("Budgetar kan bara sättas för utgiftskategorier", { categoryId: "Inte en utgiftskategori" }, "category_kind_mismatch");
      if (!Number.isSafeInteger(body.limitMinor) || body.limitMinor < 0) invalid("Ogiltig budget", { limitMinor: "Måste vara 0 eller större" });
      const existing = db.budgets.find((b) => b.categoryId === body.categoryId && b.month === month);
      if (existing) {
        existing.limitMinor = body.limitMinor;
        write(db);
        return existing;
      }
      const budget: Budget = { id: id(), categoryId: body.categoryId, month, limitMinor: body.limitMinor };
      db.budgets.push(budget);
      write(db);
      return budget;
    }),
  };

  return {
    api,
    exportBackup: () => exclusive(() => JSON.stringify(read(), null, 2)),
    importBackup: (text: string) => exclusive(() => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        throw new ApiError("Filen är inte en giltig säkerhetskopia.", 422, "invalid_backup");
      }
      let db: Db;
      try {
        db = parseBackup(parsed);
      } catch {
        throw new ApiError("Filen är inte en giltig säkerhetskopia.", 422, "invalid_backup");
      }
      write(db);
    }),
  };
}

function setActive(read: () => Db, write: (db: Db) => void, employeeId: string, active: boolean): Employee {
  const db = read();
  const existing = db.employees.find((e) => e.id === employeeId);
  if (!existing) missing("Den anställda");
  existing.active = active;
  existing.updatedAt = nowIso();
  write(db);
  return existing;
}
