import { z } from "zod";
import * as S from "../schemas.js";

type Op = {
  tag: string; summary: string; auth?: boolean;
  query?: z.ZodType; params?: z.ZodType; body?: z.ZodType;
  ok: { status: number; schema?: z.ZodType; description?: string };
  errors?: number[];
};

const list = (item: z.ZodType, id: string) => S.listOf(item, id);

const ops: Record<string, Record<string, Op>> = {
  "/auth/login": { post: { tag: "Auth", summary: "Log in with email and password; sets the session cookie", auth: false, body: S.LoginBody, ok: { status: 200, schema: S.UserResponse }, errors: [401, 422] } },
  "/auth/logout": { post: { tag: "Auth", summary: "Log out; revokes the current session on the server and clears the cookie", auth: false, ok: { status: 204 }, errors: [] } },
  "/auth/logout-all": { post: { tag: "Auth", summary: "Revoke all of the user's sessions (every device) and clear the cookie", ok: { status: 204 } } },
  "/auth/me": { get: { tag: "Auth", summary: "Current user", ok: { status: 200, schema: S.UserResponse } } },

  "/today": { get: { tag: "Today", summary: "Aggregate for the start screen (day boundaries in Europe/Stockholm)", query: S.TodayQuery, ok: { status: 200, schema: S.Today } } },

  "/tasks": {
    get: { tag: "Tasks", summary: "List tasks", query: S.TaskListQuery, ok: { status: 200, schema: list(S.Task, "TaskList") } },
    post: { tag: "Tasks", summary: "Create a task", body: S.TaskCreate, ok: { status: 201, schema: S.Task } },
  },
  "/tasks/{id}": {
    get: { tag: "Tasks", summary: "Get a task", params: S.IdParams, ok: { status: 200, schema: S.Task } },
    patch: { tag: "Tasks", summary: "Update a task (status 'done' stamps completedAt; reopening clears it)", params: S.IdParams, body: S.TaskPatch, ok: { status: 200, schema: S.Task } },
    delete: { tag: "Tasks", summary: "Delete a task", params: S.IdParams, ok: { status: 204 } },
  },

  "/events": {
    get: { tag: "Events", summary: "List events overlapping [from, to]", query: S.EventListQuery, ok: { status: 200, schema: list(S.Event, "EventList") } },
    post: { tag: "Events", summary: "Create an event", body: S.EventCreate, ok: { status: 201, schema: S.Event } },
  },
  "/events/{id}": {
    patch: { tag: "Events", summary: "Update an event", params: S.IdParams, body: S.EventPatch, ok: { status: 200, schema: S.Event } },
    delete: { tag: "Events", summary: "Delete an event", params: S.IdParams, ok: { status: 204 } },
  },

  "/employees": {
    get: { tag: "Team", summary: "List employees", query: S.EmployeeListQuery, ok: { status: 200, schema: list(S.Employee, "EmployeeList") } },
    post: { tag: "Team", summary: "Create an employee", body: S.EmployeeCreate, ok: { status: 201, schema: S.Employee } },
  },
  "/employees/{id}": {
    get: { tag: "Team", summary: "Get an employee with upcoming shifts, open tasks, latest notes and upcoming reminders", params: S.IdParams, ok: { status: 200, schema: S.EmployeeDetailFull } },
    patch: { tag: "Team", summary: "Update an employee", params: S.IdParams, body: S.EmployeePatch, ok: { status: 200, schema: S.Employee } },
    delete: { tag: "Team", summary: "Archive an employee (sets active=false; never a hard delete)", params: S.IdParams, ok: { status: 204 } },
  },
  "/employees/{id}/archive": { post: { tag: "Team", summary: "Archive an employee", params: S.IdParams, ok: { status: 200, schema: S.Employee } } },
  "/employees/{id}/restore": { post: { tag: "Team", summary: "Restore an archived employee", params: S.IdParams, ok: { status: 200, schema: S.Employee } } },

  "/shifts": {
    get: { tag: "Team", summary: "List shifts overlapping [from, to]", query: S.ShiftListQuery, ok: { status: 200, schema: list(S.Shift, "ShiftList") } },
    post: { tag: "Team", summary: "Create a shift (409 if it overlaps another shift for the same employee)", body: S.ShiftCreate, ok: { status: 201, schema: S.Shift }, errors: [401, 404, 409, 422] },
  },
  "/shifts/{id}": {
    patch: { tag: "Team", summary: "Update a shift (409 on overlap)", params: S.IdParams, body: S.ShiftPatch, ok: { status: 200, schema: S.Shift }, errors: [401, 404, 409, 422] },
    delete: { tag: "Team", summary: "Delete a shift", params: S.IdParams, ok: { status: 204 } },
  },

  "/shift-templates": {
    get: { tag: "Team", summary: "List shift templates (ordered by start time)", ok: { status: 200, schema: list(S.ShiftTemplate, "ShiftTemplateList") } },
    post: { tag: "Team", summary: "Create a shift template", body: S.ShiftTemplateCreate, ok: { status: 201, schema: S.ShiftTemplate } },
  },
  "/shift-templates/{id}": {
    patch: { tag: "Team", summary: "Update a shift template", params: S.IdParams, body: S.ShiftTemplatePatch, ok: { status: 200, schema: S.ShiftTemplate } },
    delete: { tag: "Team", summary: "Delete a shift template", params: S.IdParams, ok: { status: 204 } },
  },

  "/notes": {
    get: { tag: "Notes", summary: "List notes (pinned first, then most recently updated)", query: S.NoteListQuery, ok: { status: 200, schema: list(S.Note, "NoteList") } },
    post: { tag: "Notes", summary: "Create a note (422 if linked to both an employee and a task; a one_on_one note with an employee updates lastOneOnOneOn)", body: S.NoteCreate, ok: { status: 201, schema: S.Note } },
  },
  "/notes/{id}": {
    patch: { tag: "Notes", summary: "Update a note", params: S.IdParams, body: S.NotePatch, ok: { status: 200, schema: S.Note } },
    delete: { tag: "Notes", summary: "Delete a note", params: S.IdParams, ok: { status: 204 } },
  },

  "/reminders": {
    get: { tag: "Reminders", summary: "List reminders/follow-ups (by remindAt ascending)", query: S.ReminderListQuery, ok: { status: 200, schema: list(S.Reminder, "ReminderList") } },
    post: { tag: "Reminders", summary: "Create a reminder/follow-up", body: S.ReminderCreate, ok: { status: 201, schema: S.Reminder } },
  },
  "/work-areas": {
    get: { tag: "Work areas", summary: "List work areas (arbetsområden), ordered by sortOrder then name", query: S.WorkAreaListQuery, ok: { status: 200, schema: list(S.WorkArea, "WorkAreaList") } },
    post: { tag: "Work areas", summary: "Create a work area (409 if the name already exists)", body: S.WorkAreaCreate, ok: { status: 201, schema: S.WorkArea }, errors: [401, 409, 422] },
  },
  "/work-areas/{id}": {
    patch: { tag: "Work areas", summary: "Update a work area (archived: true/false archives or restores it)", params: S.IdParams, body: S.WorkAreaPatch, ok: { status: 200, schema: S.WorkArea }, errors: [401, 404, 409, 422] },
    delete: { tag: "Work areas", summary: "Delete a work area; if any shift or shift template uses it, it is archived instead", params: S.IdParams, ok: { status: 204 } },
  },

  "/reminders/{id}": {
    get: { tag: "Reminders", summary: "Get a reminder", params: S.IdParams, ok: { status: 200, schema: S.Reminder } },
    patch: { tag: "Reminders", summary: "Update a reminder (done: true stamps completedAt; done: false clears it). Completing a repeating reminder creates the next occurrence, returned as nextReminder. Completing a one_on_one reminder with an employee updates lastOneOnOneOn.", params: S.IdParams, body: S.ReminderPatch, ok: { status: 200, schema: S.ReminderWithNext } },
    delete: { tag: "Reminders", summary: "Delete a reminder", params: S.IdParams, ok: { status: 204 } },
  },
  "/reminders/{id}/snooze": {
    post: { tag: "Reminders", summary: "Snooze a reminder: { until } or { preset: 1h | tomorrow_9 | next_week }. Moves remindAt and reopens it.", params: S.IdParams, body: S.ReminderSnooze, ok: { status: 200, schema: S.Reminder } },
  },

  "/absences": {
    get: { tag: "Absences", summary: "List absences (by startsOn ascending); from/to are dates and match overlapping absences", query: S.AbsenceListQuery, ok: { status: 200, schema: list(S.AbsenceWithEmployee, "AbsenceList") } },
    post: { tag: "Absences", summary: "Create an absence", body: S.AbsenceCreate, ok: { status: 201, schema: S.Absence } },
  },
  "/absences/{id}": {
    patch: { tag: "Absences", summary: "Update an absence", params: S.IdParams, body: S.AbsencePatch, ok: { status: 200, schema: S.Absence } },
    delete: { tag: "Absences", summary: "Delete an absence", params: S.IdParams, ok: { status: 204 } },
  },

  "/checklists": {
    get: { tag: "Checklists", summary: "List checklists with active items and completed for the date (default today in Stockholm)", query: S.ChecklistListQuery, ok: { status: 200, schema: list(S.Checklist, "ChecklistList") } },
    post: { tag: "Checklists", summary: "Create a checklist, optionally with items (409 if the name exists)", body: S.ChecklistCreate, ok: { status: 201, schema: S.Checklist }, errors: [401, 409, 422] },
  },
  "/checklists/completions": {
    put: { tag: "Checklists", summary: "Mark a checklist item completed or not for a date (idempotent)", body: S.ChecklistCompletionPut, ok: { status: 200, schema: S.ChecklistCompletionResult } },
  },
  "/checklists/{id}": {
    patch: { tag: "Checklists", summary: "Update a checklist", params: S.IdParams, body: S.ChecklistPatch, ok: { status: 200, schema: S.Checklist }, errors: [401, 404, 409, 422] },
    delete: { tag: "Checklists", summary: "Delete a checklist; archived instead if any item has completions", params: S.IdParams, ok: { status: 204 } },
  },
  "/checklists/{id}/items": {
    post: { tag: "Checklists", summary: "Add an item to a checklist", params: S.IdParams, body: S.ChecklistItemCreate, ok: { status: 201, schema: S.ChecklistItem } },
  },
  "/checklist-items/{id}": {
    patch: { tag: "Checklists", summary: "Update a checklist item (active: false hides it)", params: S.IdParams, body: S.ChecklistItemPatch, ok: { status: 200, schema: S.ChecklistItem } },
    delete: { tag: "Checklists", summary: "Delete a checklist item", params: S.IdParams, ok: { status: 204 } },
  },

  "/templates": {
    get: { tag: "Snabbsvar", summary: "List Snabbsvar (response templates), ordered by sortOrder then title; filter by category or q", query: S.ResponseTemplateListQuery, ok: { status: 200, schema: list(S.ResponseTemplate, "ResponseTemplateList") } },
    post: { tag: "Snabbsvar", summary: "Create a Snabbsvar", body: S.ResponseTemplateCreate, ok: { status: 201, schema: S.ResponseTemplate } },
  },
  "/templates/seed": {
    post: { tag: "Snabbsvar", summary: "Idempotently seed the 4 default Swedish Snabbsvar if the owner has none; returns { seeded, items }", ok: { status: 200, description: "{ seeded, items }" } },
  },
  "/templates/{id}": {
    patch: { tag: "Snabbsvar", summary: "Update a Snabbsvar", params: S.IdParams, body: S.ResponseTemplatePatch, ok: { status: 200, schema: S.ResponseTemplate } },
    delete: { tag: "Snabbsvar", summary: "Delete a Snabbsvar", params: S.IdParams, ok: { status: 204 } },
  },
  "/templates/{id}/use": {
    post: { tag: "Snabbsvar", summary: "Record that a Snabbsvar was copied: increments usageCount and sets lastUsedAt", params: S.IdParams, ok: { status: 200, schema: S.ResponseTemplate } },
  },
  "/search": {
    get: { tag: "Search", summary: "Global search (Sök): case-insensitive across employees, tasks, reminders, notes, Snabbsvar, work areas and coaching sessions", query: S.SearchQuery, ok: { status: 200, schema: S.SearchResult } },
  },
  "/calendar/export.ics": {
    get: { tag: "Calendar", summary: "Export follow-ups (and optionally shifts and birthdays/anniversaries) as an iCalendar (.ics) file", query: S.CalendarExportQuery, ok: { status: 200, description: "iCalendar file (text/calendar; charset=utf-8)" } },
  },
  "/coaching": {
    get: { tag: "Coaching", summary: "List coaching & QA sessions (newest first); filter by employeeId, from, to (session dates)", query: S.CoachingListQuery, ok: { status: 200, schema: list(S.CoachingSession, "CoachingSessionList") } },
    post: { tag: "Coaching", summary: "Log a coaching / QA session", body: S.CoachingSessionCreate, ok: { status: 201, schema: S.CoachingSession } },
  },
  "/coaching/{id}": {
    get: { tag: "Coaching", summary: "Get a coaching session", params: S.IdParams, ok: { status: 200, schema: S.CoachingSession } },
    patch: { tag: "Coaching", summary: "Update a coaching session", params: S.IdParams, body: S.CoachingSessionPatch, ok: { status: 200, schema: S.CoachingSession } },
    delete: { tag: "Coaching", summary: "Delete a coaching session", params: S.IdParams, ok: { status: 204 } },
  },
  "/kpis": {
    get: { tag: "KPIs", summary: "List KPI entries (by entryDate ascending); filter by employeeId, workAreaId, from, to, scope=team|agent", query: S.KpiListQuery, ok: { status: 200, schema: list(S.KpiEntry, "KpiEntryList") } },
    post: { tag: "KPIs", summary: "Log a KPI entry (employeeId null/omitted = team-wide)", body: S.KpiEntryCreate, ok: { status: 201, schema: S.KpiEntry } },
  },
  "/kpis/summary": {
    get: { tag: "KPIs", summary: "KPI averages for the last N days vs the previous N days, with trend deltas", query: S.KpiSummaryQuery, ok: { status: 200, schema: S.KpiSummary } },
  },
  "/kpis/{id}": {
    get: { tag: "KPIs", summary: "Get a KPI entry", params: S.IdParams, ok: { status: 200, schema: S.KpiEntry } },
    patch: { tag: "KPIs", summary: "Update a KPI entry", params: S.IdParams, body: S.KpiEntryPatch, ok: { status: 200, schema: S.KpiEntry } },
    delete: { tag: "KPIs", summary: "Delete a KPI entry", params: S.IdParams, ok: { status: 204 } },
  },
  "/employees/{id}/onboarding": {
    get: { tag: "Onboarding", summary: "Onboarding checklist (introduktion) for an employee with progress counts", params: S.IdParams, ok: { status: 200, schema: S.OnboardingList } },
    post: { tag: "Onboarding", summary: "Add a custom onboarding item", params: S.IdParams, body: S.OnboardingItemCreate, ok: { status: 201, schema: S.OnboardingItem } },
  },
  "/employees/{id}/onboarding/seed": {
    post: { tag: "Onboarding", summary: "Idempotently seed the default Swedish CS onboarding checklist if the employee has none; returns { seeded, items, completedCount, totalCount, percentComplete }", params: S.IdParams, ok: { status: 200, schema: S.OnboardingSeedResult } },
  },
  "/onboarding/{itemId}": {
    patch: { tag: "Onboarding", summary: "Update an onboarding item or toggle completed", params: S.ItemIdParams, body: S.OnboardingItemPatch, ok: { status: 200, schema: S.OnboardingItem } },
    delete: { tag: "Onboarding", summary: "Delete an onboarding item", params: S.ItemIdParams, ok: { status: 204 } },
  },
  "/breaks": {
    get: { tag: "Breaks", summary: "List break/lunch slots (Raster); filter by date, from, to, employeeId, workAreaId", query: S.BreakListQuery, ok: { status: 200, schema: list(S.BreakSlot, "BreakSlotList") } },
    post: { tag: "Breaks", summary: "Create a break/lunch slot; workAreaId defaults to the employee's shift area that day", body: S.BreakSlotCreate, ok: { status: 201, schema: S.BreakSlot } },
  },
  "/breaks/{id}": {
    get: { tag: "Breaks", summary: "Get a break slot", params: S.IdParams, ok: { status: 200, schema: S.BreakSlot } },
    patch: { tag: "Breaks", summary: "Update a break slot", params: S.IdParams, body: S.BreakSlotPatch, ok: { status: 200, schema: S.BreakSlot } },
    delete: { tag: "Breaks", summary: "Delete a break slot", params: S.IdParams, ok: { status: 204 } },
  },
  "/incidents": {
    get: { tag: "Incidents", summary: "List incidents (Driftstörningar), newest start first; filter by status=active|resolved|all, from, to, workAreaId", query: S.IncidentListQuery, ok: { status: 200, schema: list(S.Incident, "IncidentList") } },
    post: { tag: "Incidents", summary: "Log an incident (startedAt defaults to now)", body: S.IncidentCreate, ok: { status: 201, schema: S.Incident } },
  },
  "/incidents/{id}": {
    get: { tag: "Incidents", summary: "Get an incident", params: S.IdParams, ok: { status: 200, schema: S.Incident } },
    patch: { tag: "Incidents", summary: "Update an incident (resolvedAt: null reopens it)", params: S.IdParams, body: S.IncidentPatch, ok: { status: 200, schema: S.Incident } },
    delete: { tag: "Incidents", summary: "Delete an incident", params: S.IdParams, ok: { status: 204 } },
  },
  "/incidents/{id}/resolve": {
    post: { tag: "Incidents", summary: "Avsluta: mark an incident resolved (resolvedAt defaults to now)", params: S.IdParams, body: S.IncidentResolve, ok: { status: 200, schema: S.Incident } },
  },
  "/incidents/{id}/reopen": {
    post: { tag: "Incidents", summary: "Återöppna: clear resolvedAt", params: S.IdParams, ok: { status: 200, schema: S.Incident } },
  },
  "/skills/matrix": {
    get: { tag: "Skills", summary: "Kompetensmatris: employees x work areas with skill levels, plus languages", query: S.SkillsMatrixQuery, ok: { status: 200, schema: S.SkillsMatrix } },
  },
  "/employees/{id}/skills": {
    put: { tag: "Skills", summary: "Replace an employee's skillLevels and/or languageLevels", params: S.IdParams, body: S.EmployeeSkillsPut, ok: { status: 200, schema: S.Employee } },
  },
  "/coverage/suggestions": {
    get: { tag: "Skills", summary: "Täckningshjälp: employees who can cover a work area on a date", query: S.CoverageQuery, ok: { status: 200, schema: S.CoverageSuggestions } },
  },
  "/team-pulses": {
    get: { tag: "Team pulse", summary: "List team pulses (Team-puls) by date; filter from, to", query: S.TeamPulseListQuery, ok: { status: 200, schema: list(S.TeamPulse, "TeamPulseList") } },
  },
  "/team-pulses/{date}": {
    get: { tag: "Team pulse", summary: "Get the team pulse for a date, or null", params: S.DateParams, ok: { status: 200, schema: S.TeamPulse.nullable() } },
    put: { tag: "Team pulse", summary: "Set (upsert) the team pulse for a date; one per date, latest wins", params: S.DateParams, body: S.TeamPulsePut, ok: { status: 200, schema: S.TeamPulse } },
    delete: { tag: "Team pulse", summary: "Clear the team pulse for a date (idempotent)", params: S.DateParams, ok: { status: 204 } },
  },
  "/contact-trends": {
    get: { tag: "Contact trends", summary: "Kundtrender for an ISO week with count, previousCount and delta; ?weekStart= any date in the week", query: S.ContactTrendListQuery, ok: { status: 200, schema: S.ContactTrendWeek } },
    post: { tag: "Contact trends", summary: "Create a contact trend (reason)", body: S.ContactTrendCreate, ok: { status: 201, schema: S.ContactTrend } },
  },
  "/contact-trends/top": {
    get: { tag: "Contact trends", summary: "Top contact trends of a week by count (default top 3)", query: S.ContactTrendTopQuery, ok: { status: 200, description: "{ weekStart, items: [{ id, label, count }] }" } },
  },
  "/contact-trends/reset-week": {
    post: { tag: "Contact trends", summary: "Nollställ veckan: set that week's counts to 0 (other weeks kept)", body: S.ContactTrendReset, ok: { status: 200, description: "{ weekStart, reset }" } },
  },
  "/contact-trends/{id}": {
    patch: { tag: "Contact trends", summary: "Rename, move, reorder or archive a contact trend", params: S.IdParams, body: S.ContactTrendPatch, ok: { status: 200, schema: S.ContactTrend } },
    delete: { tag: "Contact trends", summary: "Delete a contact trend and its counts", params: S.IdParams, ok: { status: 204 } },
  },
  "/contact-trends/{id}/increment": {
    post: { tag: "Contact trends", summary: "+1 (or delta) for an ISO week; count never goes below 0", params: S.IdParams, body: S.ContactTrendIncrement, ok: { status: 200, schema: S.ContactTrendWeekItem } },
  },
  "/escalation-contacts": {
    get: { tag: "Escalation contacts", summary: "List escalation contacts (Kontakter); filter by q and area", query: S.EscalationContactListQuery, ok: { status: 200, schema: list(S.EscalationContact, "EscalationContactList") } },
    post: { tag: "Escalation contacts", summary: "Create an escalation contact", body: S.EscalationContactCreate, ok: { status: 201, schema: S.EscalationContact } },
  },
  "/escalation-contacts/{id}": {
    get: { tag: "Escalation contacts", summary: "Get an escalation contact", params: S.IdParams, ok: { status: 200, schema: S.EscalationContact } },
    patch: { tag: "Escalation contacts", summary: "Update an escalation contact", params: S.IdParams, body: S.EscalationContactPatch, ok: { status: 200, schema: S.EscalationContact } },
    delete: { tag: "Escalation contacts", summary: "Delete an escalation contact", params: S.IdParams, ok: { status: 204 } },
  },
  "/quick-captures": {
    get: { tag: "Quick captures", summary: "List quick captures (Inkorg), newest first; ?status=inbox (default)|converted|dismissed|all", query: S.QuickCaptureListQuery, ok: { status: 200, schema: list(S.QuickCapture, "QuickCaptureList") } },
    post: { tag: "Quick captures", summary: "Snabbfångst: add a capture to the inbox", body: S.QuickCaptureCreate, ok: { status: 201, schema: S.QuickCapture } },
  },
  "/quick-captures/{id}": {
    get: { tag: "Quick captures", summary: "Get a quick capture", params: S.IdParams, ok: { status: 200, schema: S.QuickCapture } },
    patch: { tag: "Quick captures", summary: "Edit text or set status inbox/dismissed", params: S.IdParams, body: S.QuickCapturePatch, ok: { status: 200, schema: S.QuickCapture } },
    delete: { tag: "Quick captures", summary: "Delete a quick capture", params: S.IdParams, ok: { status: 204 } },
  },
  "/quick-captures/{id}/dismiss": {
    post: { tag: "Quick captures", summary: "Avfärda a quick capture", params: S.IdParams, ok: { status: 200, schema: S.QuickCapture } },
  },
  "/quick-captures/{id}/restore": {
    post: { tag: "Quick captures", summary: "Ångra: move a dismissed quick capture back to the inbox", params: S.IdParams, ok: { status: 200, schema: S.QuickCapture } },
  },
  "/quick-captures/{id}/convert": {
    post: { tag: "Quick captures", summary: "Convert to a follow-up, task or note: link an existing item ({ type, id }) or create one from the text. Returns { capture, created }", params: S.IdParams, body: S.QuickCaptureConvert, ok: { status: 200, description: "{ capture, created }" }, errors: [401, 404, 422] },
  },
  "/reports/weekly": {
    get: { tag: "Reports", summary: "Veckorapport: weekly summary (ISO week Mon-Sun, Stockholm) with structured data and Swedish summaryText", query: S.WeeklyReportQuery, ok: { status: 200, schema: S.WeeklyReport } },
  },
};

export function buildOpenApi() {
  const registry: any = z.registry<{ id?: string }>();
  // Register named schemas so they become reusable components.
  for (const s of Object.values(S) as any[]) {
    const id = s?.meta?.()?.id;
    if (id) registry.add(s, { id });
  }
  const components: Record<string, unknown> = {};
  const js = (schema: z.ZodType, io: "input" | "output") => {
    const out = z.toJSONSchema(schema as any, {
      io, target: "draft-2020-12", unrepresentable: "any",
      metadata: registry as any,
      uri: (id: string) => `#/components/schemas/${id}`,
    }) as any;
    if (out.$defs) {
      for (const [k, v] of Object.entries<any>(out.$defs)) { delete v.id; components[k] = v; }
      delete out.$defs;
    }
    delete out.$schema;
    return out;
  };

  const errRef = { $ref: "#/components/schemas/Error" };
  const errDesc: Record<number, string> = {
    400: "Bad request (e.g. malformed JSON or cursor)", 401: "Not authenticated", 404: "Not found",
    409: "Conflict", 422: "Validation failed",
  };
  const paths: Record<string, any> = {};
  for (const [p, methods] of Object.entries(ops)) {
    paths[p] = {};
    for (const [m, op] of Object.entries(methods)) {
      const parameters: any[] = [];
      if (op.params) {
        const s = js(op.params, "input");
        for (const [name, sch] of Object.entries(s.properties ?? {})) parameters.push({ name, in: "path", required: true, schema: sch });
      }
      if (op.query) {
        const s = js(op.query, "input");
        const req: string[] = s.required ?? [];
        for (const [name, sch] of Object.entries(s.properties ?? {})) parameters.push({ name, in: "query", required: req.includes(name), schema: sch });
      }
      const errors = op.errors ?? (op.auth === false ? [422] : ["params" in op || p.includes("{id}") ? 404 : null, 401, 422].filter(Boolean) as number[]);
      const responses: Record<string, any> = {
        [op.ok.status]: op.ok.schema
          ? { description: op.ok.description ?? "OK", content: { "application/json": { schema: js(op.ok.schema, "output") } } }
          : { description: op.ok.description ?? "No content" },
      };
      for (const e of errors) responses[e] = { description: errDesc[e], content: { "application/json": { schema: errRef } } };
      paths[p][m] = {
        tags: [op.tag],
        summary: op.summary,
        operationId: `${m}_${p.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
        ...(op.auth === false ? { security: [] } : { security: [{ sessionCookie: [] }] }),
        ...(parameters.length ? { parameters } : {}),
        ...(op.body ? { requestBody: { required: true, content: { "application/json": { schema: js(op.body, "input") } } } } : {}),
        responses,
      };
    }
  }
  const fixed = JSON.parse(JSON.stringify({ paths, components }).replaceAll('"#/$defs/', '"#/components/schemas/'));
  js(S.ErrorResponse, "output");

  return JSON.parse(JSON.stringify({
    openapi: "3.1.0",
    info: {
      title: "Leo's Customer Service Team Leader Assistant API",
      version: "1.0.0",
      description: "REST API under /api/v1. Session-cookie auth (cookie 'sid' holds a random server-side session token; sessions expire after 30 days of inactivity or 90 days after login, and are revoked on logout). Timestamps are ISO 8601 UTC; day/month boundaries use Europe/Stockholm.",
    },
    servers: [{ url: "/api/v1" }],
    tags: ["Auth", "Today", "Tasks", "Reminders", "Events", "Team", "Work areas", "Absences", "Checklists", "Notes", "Snabbsvar", "Search", "Calendar", "Coaching", "KPIs", "Onboarding", "Breaks", "Incidents", "Skills", "Team pulse", "Contact trends", "Escalation contacts", "Quick captures", "Reports"].map((name) => ({ name })),
    paths: fixed.paths,
    components: {
      schemas: { ...components, ...fixed.components.schemas },
      securitySchemes: { sessionCookie: { type: "apiKey", in: "cookie", name: "sid" } },
    },
  }).replaceAll('"#/$defs/', '"#/components/schemas/'));
}
