import { localDate } from "./time";
import type { Task, TaskPriority } from "../api/types";

const RANK: Record<TaskPriority, number> = { high: 0, normal: 1, low: 2 };

export function taskDueDate(task: Pick<Task, "dueAt">): string | null {
  return task.dueAt ? localDate(new Date(task.dueAt)) : null;
}

export function isOverdue(task: Pick<Task, "dueAt" | "status">, today: string): boolean {
  if (task.status === "done" || !task.dueAt) return false;
  const due = taskDueDate(task);
  return due != null && due < today;
}

export function compareTasks(a: Task, b: Task, today: string): number {
  const done = Number(a.status === "done") - Number(b.status === "done");
  if (done) return done;
  const over = Number(!isOverdue(a, today)) - Number(!isOverdue(b, today));
  if (over) return over;
  const pr = (RANK[a.priority] ?? 1) - (RANK[b.priority] ?? 1);
  if (pr) return pr;
  const at = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
  const bt = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
  if (at !== bt) return at - bt;
  return a.title.localeCompare(b.title, "sv");
}

/** Idag shows overdue, due today, and tasks completed today. */
export function onTodayList(task: Task, today: string): boolean {
  const due = taskDueDate(task);
  if (task.status === "done") {
    const completed = task.completedAt ? localDate(new Date(task.completedAt)) : null;
    return due === today || completed === today;
  }
  return due != null && due <= today;
}
