import type { Employee, FollowUp, Note, ResponseTemplate, Task, WorkArea } from "../api/types";

export type SearchGroupId = "employees" | "followUps" | "tasks" | "notes" | "templates" | "areas";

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
  { id: "tasks", label: "Uppgifter" },
  { id: "notes", label: "Anteckningar" },
  { id: "templates", label: "Snabbsvar" },
  { id: "areas", label: "Arbetsområden" },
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
  tasks: Task[];
  notes: Note[];
  templates: ResponseTemplate[];
  areas: WorkArea[];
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

  const tasks = data.tasks.filter((row) => matchesQuery(
    `${row.title} ${row.description ?? ""}`,
    q,
  )).map((row) => hit("tasks", row.id, row.title, row.description ?? ""));

  const notes = data.notes.filter((row) => matchesQuery(
    `${row.title ?? ""} ${row.body}`,
    q,
  )).map((row) => hit("notes", row.id, row.title || row.body.split("\n")[0] || row.body, row.body));

  const templates = data.templates.filter((row) => matchesQuery(
    `${row.title} ${row.category} ${row.body}`,
    q,
  )).map((row) => hit("templates", row.id, row.title, row.body));

  const areas = data.areas.filter((row) => matchesQuery(row.name, q))
    .map((row) => hit("areas", row.id, row.name, ""));

  const grouped: Record<SearchGroupId, SearchHit[]> = {
    employees, followUps, tasks, notes, templates, areas,
  };

  return SEARCH_GROUP_ORDER
    .map((group) => ({ ...group, hits: grouped[group.id] }))
    .filter((group) => group.hits.length > 0);
}
