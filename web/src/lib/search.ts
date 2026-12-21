import type { CoachingSession, ContactTrend, Employee, EscalationContact, FollowUp, Incident, Note, QuickCapture, ResponseTemplate, Task, WorkArea } from "../api/types";
import { coachingSessionKindLabel } from "./coaching";

export type SearchGroupId = "employees" | "followUps" | "incidents" | "tasks" | "notes" | "coaching" | "templates" | "areas" | "inbox" | "trends" | "contacts";

export type SearchHit = {
  id: string;
  group: SearchGroupId;
  title: string;
  subtitle: string;
};

export type SearchGroup = {
  id: SearchGroupId;
  label: string;
  hits: SearchHit[];
};

export const SEARCH_GROUP_ORDER: { id: SearchGroupId; label: string }[] = [
  { id: "employees", label: "Medarbetare" },
  { id: "followUps", label: "Uppföljningar" },
  { id: "incidents", label: "Driftstörningar" },
  { id: "tasks", label: "Uppgifter" },
  { id: "notes", label: "Anteckningar" },
  { id: "coaching", label: "Coaching" },
  { id: "templates", label: "Snabbsvar" },
  { id: "areas", label: "Arbetsområden" },
  { id: "inbox", label: "Inkorg" },
  { id: "trends", label: "Kundtrender" },
  { id: "contacts", label: "Kontakter" },
];

/** Case- and diacritic-insensitive fold for Swedish search. */
export function foldSearch(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("sv-SE");
}

export function matchesQuery(haystack: string, query: string): boolean {
  const q = foldSearch(query.trim());
  if (!q) return false;
  return foldSearch(haystack).includes(q);
}

function hit(group: SearchGroupId, id: string, title: string, subtitle: string): SearchHit {
  return { id, group, title, subtitle };
}

export function searchApp(query: string, data: {
  employees: Employee[];
  followUps: FollowUp[];
  incidents?: Incident[];
  tasks: Task[];
  notes: Note[];
  coachingSessions?: CoachingSession[];
  templates: ResponseTemplate[];
  areas: WorkArea[];
  employeesById?: Map<string, string>;
  quickCaptures?: QuickCapture[];
  contactTrends?: ContactTrend[];
  escalationContacts?: EscalationContact[];
}): SearchGroup[] {
  const q = query.trim();
  if (q.length < 1) return [];

  const employees = data.employees.filter((row) => matchesQuery(
    `${row.name} ${row.roleTitle ?? ""} ${row.skills} ${row.phone ?? ""} ${row.email ?? ""}`,
    q,
  )).map((row) => hit("employees", row.id, row.name, row.roleTitle ?? ""));

  const followUps = data.followUps.filter((row) => matchesQuery(
    `${row.title} ${row.caseId ?? ""}`,
    q,
  )).map((row) => hit("followUps", row.id, row.title, row.caseId ? `#${row.caseId}` : ""));

  const incidents = (data.incidents ?? []).filter((row) => matchesQuery(
    `${row.title} ${row.workaround} ${row.ticketId ?? ""}`,
    q,
  )).map((row) => hit("incidents", row.id, row.title, row.ticketId ? `#${row.ticketId}` : row.workaround));

  const tasks = data.tasks.filter((row) => matchesQuery(
    `${row.title} ${row.description ?? ""}`,
    q,
  )).map((row) => hit("tasks", row.id, row.title, row.description ?? ""));

  const notes = data.notes.filter((row) => matchesQuery(
    `${row.title ?? ""} ${row.body}`,
    q,
  )).map((row) => hit("notes", row.id, row.title || row.body.split("\n")[0] || row.body, row.body));

  const names = data.employeesById ?? new Map(data.employees.map((row) => [row.id, row.name]));
  const coaching = (data.coachingSessions ?? []).filter((row) => matchesQuery(
    `${coachingSessionKindLabel(row.kind)} ${row.notes} ${row.actionItems ?? ""} ${row.caseId ?? ""} ${names.get(row.employeeId) ?? ""}`,
    q,
  )).map((row) => hit("coaching", row.id, names.get(row.employeeId) ?? coachingSessionKindLabel(row.kind), row.notes));

  const templates = data.templates.filter((row) => matchesQuery(
    `${row.title} ${row.category} ${row.body}`,
    q,
  )).map((row) => hit("templates", row.id, row.title, row.body));

  const areas = data.areas.filter((row) => matchesQuery(row.name, q))
    .map((row) => hit("areas", row.id, row.name, ""));

  const inbox = (data.quickCaptures ?? []).filter((row) => row.status === "inbox" && matchesQuery(row.text, q))
    .map((row) => hit("inbox", row.id, row.text, ""));

  const trends = (data.contactTrends ?? []).filter((row) => !row.archived && matchesQuery(row.label, q))
    .map((row) => hit("trends", row.id, row.label, ""));

  const contacts = (data.escalationContacts ?? []).filter((row) => matchesQuery(
    `${row.name} ${row.area} ${row.contact} ${row.notes ?? ""}`,
    q,
  )).map((row) => hit("contacts", row.id, row.name, row.contact));

  const grouped: Record<SearchGroupId, SearchHit[]> = {
    employees, followUps, incidents, tasks, notes, coaching, templates, areas, inbox, trends, contacts,
  };

  return SEARCH_GROUP_ORDER
    .map((group) => ({ ...group, hits: grouped[group.id] }))
    .filter((group) => group.hits.length > 0);
}
