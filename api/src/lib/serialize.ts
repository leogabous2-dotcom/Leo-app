import { oneOnOneStatus } from "./followups.js";
import { localDate } from "./time.js";
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const userOut = (u: any) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, timezone: u.timezone,
  createdAt: iso(u.createdAt),
});
export const employeeOut = (e: any) => ({
  id: e.id, name: e.name, roleTitle: e.roleTitle, phone: e.phone, email: e.email, active: e.active,
  startedOn: e.startedOn, workAreaIds: e.workAreaIds ?? [],
  lastOneOnOneOn: e.lastOneOnOneOn ?? null, oneOnOneIntervalDays: e.oneOnOneIntervalDays ?? null,
  ...oneOnOneStatus(e, localDate(new Date())),
  createdAt: iso(e.createdAt), updatedAt: iso(e.updatedAt),
});
export const shiftOut = (s: any) => ({
  id: s.id, employeeId: s.employeeId, startsAt: iso(s.startsAt), endsAt: iso(s.endsAt),
  location: s.location, note: s.note, workAreaId: s.workAreaId ?? null,
});
export const taskOut = (t: any) => ({
  id: t.id, assigneeId: t.assigneeId, title: t.title, description: t.description, status: t.status,
  priority: t.priority, dueAt: iso(t.dueAt), allDay: t.allDay, completedAt: iso(t.completedAt),
  createdAt: iso(t.createdAt), updatedAt: iso(t.updatedAt),
});
export const eventOut = (e: any) => ({
  id: e.id, title: e.title, startsAt: iso(e.startsAt), endsAt: iso(e.endsAt), location: e.location,
  description: e.description,
});
export const noteOut = (n: any) => ({
  id: n.id, employeeId: n.employeeId, taskId: n.taskId, title: n.title, body: n.body, pinned: n.pinned, tag: n.tag,
  createdAt: iso(n.createdAt), updatedAt: iso(n.updatedAt),
});
export const shiftTemplateOut = (t: any) => {
  const hm = (v: string) => String(v).slice(0, 8);
  const startTime = hm(t.startTime), endTime = hm(t.endTime);
  return { id: t.id, name: t.name, startTime, endTime, overnight: endTime <= startTime, location: t.location, workAreaId: t.workAreaId ?? null, createdAt: iso(t.createdAt) };
};
export const reminderOut = (r: any) => ({
  id: r.id, employeeId: r.employeeId, title: r.title, note: r.note, remindAt: iso(r.remindAt), done: r.done,
  repeat: r.repeat, tag: r.tag, caseId: r.caseId ?? null, completedAt: iso(r.completedAt), createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
});
export const workAreaOut = (w: any) => ({
  id: w.id, name: w.name, color: w.color, minStaff: w.minStaff, sortOrder: w.sortOrder, archived: w.archived,
  createdAt: iso(w.createdAt),
});
export const workAreaBrief = (w: any) => ({ id: w.id, name: w.name, color: w.color });
export const absenceOut = (a: any) => ({
  id: a.id, employeeId: a.employeeId, kind: a.kind, startsOn: a.startsOn, endsOn: a.endsOn, note: a.note, createdAt: iso(a.createdAt),
  ...(a.employeeName !== undefined ? { employeeName: a.employeeName } : {}),
});
export const checklistItemOut = (i: any) => ({
  id: i.id, checklistId: i.checklistId, label: i.label, sortOrder: i.sortOrder, active: i.active,
  ...(i.completed !== undefined ? { completed: i.completed } : {}),
});
