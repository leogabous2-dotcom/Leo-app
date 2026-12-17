const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const userOut = (u: any) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, currency: u.currency, timezone: u.timezone,
  createdAt: iso(u.createdAt),
});
export const employeeOut = (e: any) => ({
  id: e.id, name: e.name, roleTitle: e.roleTitle, phone: e.phone, email: e.email, active: e.active,
  startedOn: e.startedOn, createdAt: iso(e.createdAt), updatedAt: iso(e.updatedAt),
});
export const shiftOut = (s: any) => ({
  id: s.id, employeeId: s.employeeId, startsAt: iso(s.startsAt), endsAt: iso(s.endsAt),
  location: s.location, note: s.note,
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
  id: n.id, employeeId: n.employeeId, taskId: n.taskId, title: n.title, body: n.body, pinned: n.pinned,
  createdAt: iso(n.createdAt), updatedAt: iso(n.updatedAt),
});
export const categoryOut = (c: any) => ({
  id: c.id, name: c.name, kind: c.kind, color: c.color, icon: c.icon, archived: c.archived,
});
export const transactionOut = (t: any) => ({
  id: t.id, categoryId: t.categoryId, kind: t.kind, amountMinor: Number(t.amountMinor), occurredOn: t.occurredOn,
  description: t.description, source: t.source, externalRef: t.externalRef, createdAt: iso(t.createdAt),
});
export const budgetOut = (b: any) => ({
  id: b.id, categoryId: b.categoryId, month: String(b.month).slice(0, 7), limitMinor: Number(b.limitMinor),
});
export const shiftTemplateOut = (t: any) => {
  const hm = (v: string) => String(v).slice(0, 8);
  const startTime = hm(t.startTime), endTime = hm(t.endTime);
  return { id: t.id, name: t.name, startTime, endTime, overnight: endTime <= startTime, location: t.location, createdAt: iso(t.createdAt) };
};
