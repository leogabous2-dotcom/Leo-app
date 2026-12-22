import { oneOnOneStatus } from "./followups.js";
import { localDate } from "./time.js";
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const userOut = (u: any) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, timezone: u.timezone,
  createdAt: iso(u.createdAt),
});
export const employeeOut = (e: any) => ({
  id: e.id, name: e.name, roleTitle: e.roleTitle, phone: e.phone, email: e.email, active: e.active,
  startedOn: e.startedOn, birthday: e.birthday ?? null, startDate: e.startDate ?? null, workAreaIds: e.workAreaIds ?? [],
  skillLevels: e.skillLevels ?? [], languageLevels: e.languageLevels ?? [],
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
  repeat: r.repeat, tag: r.tag, caseId: r.caseId ?? null, vip: r.vip ?? false, completedAt: iso(r.completedAt), createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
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
export const templateOut = (t: any) => ({
  id: t.id, title: t.title, category: t.category, body: t.body, usageCount: t.usageCount, lastUsedAt: iso(t.lastUsedAt),
  sortOrder: t.sortOrder, createdAt: iso(t.createdAt), updatedAt: iso(t.updatedAt),
});
export const coachingOut = (c: any) => ({
  id: c.id, employeeId: c.employeeId, sessionDate: c.sessionDate, caseId: c.caseId ?? null, workAreaId: c.workAreaId ?? null,
  qaScore: c.qaScore ?? null, summary: c.summary, strengths: c.strengths ?? null, actionItems: c.actionItems ?? null,
  ...(c.employeeName !== undefined ? { employeeName: c.employeeName } : {}),
  createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt),
});
export const kpiOut = (k: any) => ({
  id: k.id, entryDate: k.entryDate, employeeId: k.employeeId ?? null, workAreaId: k.workAreaId ?? null,
  csat: k.csat ?? null, ahtSeconds: k.ahtSeconds ?? null, fcrPercent: k.fcrPercent ?? null, volume: k.volume ?? null,
  notes: k.notes ?? null, createdAt: iso(k.createdAt), updatedAt: iso(k.updatedAt),
});
export const onboardingOut = (i: any) => ({
  id: i.id, employeeId: i.employeeId, title: i.title, category: i.category, dueDayOffset: i.dueDayOffset ?? null,
  completed: i.completedAt != null, completedAt: iso(i.completedAt), sortOrder: i.sortOrder,
  createdAt: iso(i.createdAt), updatedAt: iso(i.updatedAt),
});

export const breakOut = (b: any) => ({
  id: b.id, employeeId: b.employeeId, date: b.date, kind: b.kind, startsAt: b.startsAt, endsAt: b.endsAt,
  workAreaId: b.workAreaId ?? null, ...(b.employeeName !== undefined ? { employeeName: b.employeeName } : {}),
  createdAt: iso(b.createdAt), updatedAt: iso(b.updatedAt),
});
