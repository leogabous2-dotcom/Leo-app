export type User = {
  id: string;
  email: string;
  name: string;
  role: "owner" | "employee";
  currency: string;
  timezone: string;
  createdAt: string;
};

export type Employee = {
  id: string;
  name: string;
  roleTitle: string | null;
  phone: string | null;
  email: string | null;
  active: boolean;
  startedOn: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Shift = {
  id: string;
  employeeId: string;
  startsAt: string;
  endsAt: string;
  location: string | null;
  note: string | null;
};

export type TaskStatus = "todo" | "in_progress" | "done";
export type TaskPriority = "low" | "normal" | "high";

export type Task = {
  id: string;
  assigneeId: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string | null;
  allDay: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CalEvent = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  description: string | null;
};

export type Note = {
  id: string;
  employeeId: string | null;
  taskId: string | null;
  title: string | null;
  body: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Category = {
  id: string;
  name: string;
  kind: "income" | "expense";
  color: string | null;
  icon: string | null;
  archived: boolean;
};

export type TxKind = "income" | "expense";

export type Transaction = {
  id: string;
  categoryId: string | null;
  kind: TxKind;
  amountMinor: number;
  occurredOn: string;
  description: string | null;
  source: string;
  externalRef: string | null;
  createdAt: string;
};

export type Budget = {
  id: string;
  categoryId: string;
  month: string;
  limitMinor: number;
};

export type CategorySpend = {
  categoryId: string | null;
  spent: number;
  limit: number | null;
  remaining: number | null;
};

export type Summary = {
  month: string;
  income: number;
  expenses: number;
  net: number;
  byCategory: CategorySpend[];
  daily: { date: string; spent: number }[];
};

export type Today = {
  date: string;
  tasksDue: Task[];
  overdueTasks: Task[];
  events: CalEvent[];
  shifts: Shift[];
  spentToday: number;
  monthBudgetSummary: {
    month: string;
    income: number;
    expenses: number;
    net: number;
    totalLimit: number;
    budgetedSpent: number;
    remaining: number;
  };
};

export type ShiftTemplate = {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  overnight: boolean;
  location: string | null;
  createdAt: string;
};

export type EmployeeDetail = Employee & {
  upcomingShifts: Shift[];
  openTasks: Task[];
  latestNotes: Note[];
};

export type Page<T> = { items: T[]; nextCursor: string | null };

export type TaskWrite = {
  title?: string;
  description?: string | null;
  priority?: TaskPriority;
  dueAt?: string | null;
  allDay?: boolean;
  assigneeId?: string | null;
  status?: TaskStatus;
};

export type ShiftWrite = {
  employeeId?: string;
  startsAt?: string;
  endsAt?: string;
  location?: string | null;
  note?: string | null;
};

export type EmployeeWrite = {
  name?: string;
  roleTitle?: string | null;
  phone?: string | null;
  email?: string | null;
  startedOn?: string | null;
};

export type NoteWrite = {
  body?: string;
  title?: string | null;
  employeeId?: string | null;
  taskId?: string | null;
  pinned?: boolean;
};

export type TransactionWrite = {
  kind?: TxKind;
  amountMinor?: number;
  occurredOn?: string;
  categoryId?: string | null;
  description?: string | null;
};
