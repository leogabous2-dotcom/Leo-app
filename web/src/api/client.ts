import type {
  Budget, Category, Employee, EmployeeDetail, EmployeeWrite, Note, NoteWrite, Page, Shift, ShiftTemplate,
  ShiftWrite, Summary, Task, TaskWrite, Today, Transaction, TransactionWrite, User,
} from "./types";
import { ApiError } from "./errors";
import { createLocalApi } from "./local";
import { t } from "../strings";

export { ApiError };

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

function qs(query: Record<string, string | number | boolean | undefined | null>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === "") continue;
    u.set(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      credentials: "include",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(t("state.loadError"), 0, "network");
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; fields?: Record<string, string> } } | null)?.error;
    const message = err?.message || (res.status === 401 ? "Du måste logga in" : t("state.saveError"));
    if (res.status === 401 && !path.endsWith("/auth/login") && !path.endsWith("/auth/me")) onUnauthorized();
    throw new ApiError(message, res.status, err?.code ?? "error", err?.fields);
  }
  return data as T;
}

async function pages<T>(path: string, query: Record<string, string | number | boolean | undefined | null> = {}): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 25; i++) {
    const page = await request<Page<T>>(path + qs({ ...query, limit: 200, cursor }));
    items.push(...page.items);
    if (!page.nextCursor) return items;
    cursor = page.nextCursor;
  }
  return items;
}

const remoteApi = {
  me: () => request<{ user: User }>("/api/v1/auth/me"),
  login: (email: string, password: string) => request<{ user: User }>("/api/v1/auth/login", {
    method: "POST", body: JSON.stringify({ email, password }),
  }),
  logout: () => request<void>("/api/v1/auth/logout", { method: "POST" }),
  logoutAll: () => request<void>("/api/v1/auth/logout-all", { method: "POST" }),

  today: (date?: string) => request<Today>("/api/v1/today" + qs({ date })),

  tasks: () => pages<Task>("/api/v1/tasks"),
  createTask: (body: TaskWrite) => request<Task>("/api/v1/tasks", { method: "POST", body: JSON.stringify(body) }),
  patchTask: (id: string, body: TaskWrite) => request<Task>(`/api/v1/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTask: (id: string) => request<void>(`/api/v1/tasks/${id}`, { method: "DELETE" }),

  employees: (query?: { active?: "true" | "false" }) => pages<Employee>("/api/v1/employees", query ?? {}),
  employee: (id: string) => request<EmployeeDetail>(`/api/v1/employees/${id}`),
  createEmployee: (body: EmployeeWrite) => request<Employee>("/api/v1/employees", { method: "POST", body: JSON.stringify(body) }),
  patchEmployee: (id: string, body: EmployeeWrite) => request<Employee>(`/api/v1/employees/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  archiveEmployee: (id: string) => request<Employee>(`/api/v1/employees/${id}/archive`, { method: "POST" }),
  restoreEmployee: (id: string) => request<Employee>(`/api/v1/employees/${id}/restore`, { method: "POST" }),

  shifts: (query: { from?: string; to?: string; employeeId?: string }) => pages<Shift>("/api/v1/shifts", query),
  createShift: (body: ShiftWrite) => request<Shift>("/api/v1/shifts", { method: "POST", body: JSON.stringify(body) }),
  patchShift: (id: string, body: ShiftWrite) => request<Shift>(`/api/v1/shifts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteShift: (id: string) => request<void>(`/api/v1/shifts/${id}`, { method: "DELETE" }),

  templates: () => request<Page<ShiftTemplate>>("/api/v1/shift-templates").then((p) => p.items),
  createTemplate: (body: { name: string; startTime: string; endTime: string; location?: string | null }) =>
    request<ShiftTemplate>("/api/v1/shift-templates", { method: "POST", body: JSON.stringify(body) }),
  patchTemplate: (id: string, body: { name?: string; startTime?: string; endTime?: string; location?: string | null }) =>
    request<ShiftTemplate>(`/api/v1/shift-templates/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTemplate: (id: string) => request<void>(`/api/v1/shift-templates/${id}`, { method: "DELETE" }),

  notes: (query?: { q?: string; employeeId?: string; taskId?: string }) => pages<Note>("/api/v1/notes", query ?? {}),
  createNote: (body: NoteWrite) => request<Note>("/api/v1/notes", { method: "POST", body: JSON.stringify(body) }),
  patchNote: (id: string, body: NoteWrite) => request<Note>(`/api/v1/notes/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteNote: (id: string) => request<void>(`/api/v1/notes/${id}`, { method: "DELETE" }),

  categories: () => pages<Category>("/api/v1/categories"),
  createCategory: (body: { name: string; kind: "income" | "expense" }) =>
    request<Category>("/api/v1/categories", { method: "POST", body: JSON.stringify(body) }),
  patchCategory: (id: string, body: { name?: string; kind?: "income" | "expense"; archived?: boolean }) =>
    request<Category>(`/api/v1/categories/${id}`, { method: "PATCH", body: JSON.stringify(body) }),

  transactions: (query?: { from?: string; to?: string; categoryId?: string; kind?: "income" | "expense" }) =>
    pages<Transaction>("/api/v1/transactions", query ?? {}),
  createTransaction: (body: TransactionWrite) =>
    request<Transaction>("/api/v1/transactions", { method: "POST", body: JSON.stringify(body) }),
  patchTransaction: (id: string, body: TransactionWrite) =>
    request<Transaction>(`/api/v1/transactions/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTransaction: (id: string) => request<void>(`/api/v1/transactions/${id}`, { method: "DELETE" }),

  summary: (month?: string) => request<Summary>("/api/v1/summary" + qs({ month })),
  putBudget: (body: { month: string; categoryId: string; limitMinor: number }) =>
    request<Budget>("/api/v1/budgets", { method: "PUT", body: JSON.stringify(body) }),
};

// On-device mode keeps the /api/v1 client above intact and unused. Leo is signed in locally.
const localBundle = import.meta.env.VITE_STORAGE_MODE === "local" ? createLocalApi() : null;

export const isLocalMode = localBundle !== null;

export const api = localBundle ? localBundle.api : remoteApi;

export function exportLocalBackup(): Promise<string> {
  if (!localBundle) throw new ApiError("Säkerhetskopia finns bara när appen körs lokalt på enheten", 400, "local_only");
  return localBundle.exportBackup();
}

export function importLocalBackup(text: string): Promise<void> {
  if (!localBundle) throw new ApiError("Säkerhetskopia finns bara när appen körs lokalt på enheten", 400, "local_only");
  return localBundle.importBackup(text);
}

export function errorText(err: unknown, fallback: string = t("state.saveError")): string {
  return err instanceof ApiError && err.message ? err.message : fallback;
}
