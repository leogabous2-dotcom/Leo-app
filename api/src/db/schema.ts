import { sql } from "drizzle-orm";
import {
  time, boolean, check, customType, date, doublePrecision, integer, primaryKey, index, pgEnum, pgTable, text, timestamp, unique, uuid,
} from "drizzle-orm/pg-core";

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const userRole = pgEnum("user_role", ["owner", "employee"]);
export const taskStatus = pgEnum("task_status", ["todo", "in_progress", "done"]);
export const taskPriority = pgEnum("task_priority", ["low", "normal", "high"]);
export const itemTag = pgEnum("item_tag", ["general", "escalation", "callback", "one_on_one", "coaching", "feedback", "absence", "handover"]);
export const reminderRepeat = pgEnum("reminder_repeat", ["none", "daily", "weekly", "biweekly", "monthly"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: citext("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  role: userRole("role").notNull().default("owner"),
  timezone: text("timezone").notNull().default("Europe/Stockholm"),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

// Server-side sessions. Only the SHA-256 of the random cookie token is stored.
export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: tstz("created_at").notNull().defaultNow(),
  lastSeenAt: tstz("last_seen_at").notNull().defaultNow(),
  expiresAt: tstz("expires_at").notNull(),
  revokedAt: tstz("revoked_at"),
  userAgent: text("user_agent"),
  ip: text("ip"),
}, (t) => [
  index("sessions_user_id_idx").on(t.userId),
  index("sessions_expires_at_idx").on(t.expiresAt),
]);

export const employees = pgTable("employees", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  userId: uuid("user_id").unique().references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  roleTitle: text("role_title"),
  phone: text("phone"),
  email: text("email"),
  active: boolean("active").notNull().default(true),
  startedOn: date("started_on", { mode: "string" }),
  birthday: text("birthday"), // MM-DD
  startDate: text("start_date"), // YYYY-MM-DD, used for work anniversaries
  lastOneOnOneOn: date("last_one_on_one_on", { mode: "string" }),
  oneOnOneIntervalDays: integer("one_on_one_interval_days").default(14),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  index("employees_owner_id_active_idx").on(t.ownerId, t.active),
  check("employees_one_on_one_interval_days_check", sql`${t.oneOnOneIntervalDays} > 0`),
  check("employees_birthday_check", sql`${t.birthday} ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'`),
  check("employees_start_date_check", sql`${t.startDate} ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'`),
]);

export const shifts = pgTable("shifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "restrict" }),
  startsAt: tstz("starts_at").notNull(),
  endsAt: tstz("ends_at").notNull(),
  location: text("location"),
  note: text("note"),
  workAreaId: uuid("work_area_id").references((): any => workAreas.id, { onDelete: "set null" }),
}, (t) => [
  check("shifts_ends_at_check", sql`${t.endsAt} > ${t.startsAt}`),
  index("shifts_owner_id_starts_at_idx").on(t.ownerId, t.startsAt),
  index("shifts_employee_id_starts_at_idx").on(t.employeeId, t.startsAt),
  index("shifts_owner_id_work_area_id_starts_at_idx").on(t.ownerId, t.workAreaId, t.startsAt),
]);

export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  assigneeId: uuid("assignee_id").references(() => employees.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  status: taskStatus("status").notNull().default("todo"),
  priority: taskPriority("priority").notNull().default("normal"),
  dueAt: tstz("due_at"),
  allDay: boolean("all_day").notNull().default(false), // dueAt is Stockholm midnight of the due date
  completedAt: tstz("completed_at"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  index("tasks_owner_id_status_due_at_idx").on(t.ownerId, t.status, t.dueAt),
  index("tasks_assignee_id_idx").on(t.assigneeId),
]);

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  startsAt: tstz("starts_at").notNull(),
  endsAt: tstz("ends_at"),
  location: text("location"),
  description: text("description"),
}, (t) => [index("events_owner_id_starts_at_idx").on(t.ownerId, t.startsAt)]);

export const notes = pgTable("notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "restrict" }),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
  title: text("title"),
  body: text("body").notNull(),
  pinned: boolean("pinned").notNull().default(false),
  tag: itemTag("tag").notNull().default("general"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  check("notes_check", sql`num_nonnulls(${t.employeeId}, ${t.taskId}) <= 1`),
  index("notes_owner_id_updated_at_idx").on(t.ownerId, t.updatedAt.desc()),
  index("notes_employee_id_idx").on(t.employeeId),
]);

// Reusable shift presets (e.g. 07:00-15:00). end_time < start_time means the shift runs past midnight.
export const shiftTemplates = pgTable("shift_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startTime: time("start_time").notNull(),
  endTime: time("end_time").notNull(),
  location: text("location"),
  workAreaId: uuid("work_area_id").references((): any => workAreas.id, { onDelete: "set null" }),
  createdAt: tstz("created_at").notNull().defaultNow(),
}, (t) => [index("shift_templates_owner_id_idx").on(t.ownerId)]);

// Reminders ("påminnelser"): things Leo must remember, optionally about one employee.
export const reminders = pgTable("reminders", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "restrict" }),
  title: text("title").notNull(),
  note: text("note"),
  remindAt: tstz("remind_at").notNull(),
  done: boolean("done").notNull().default(false),
  repeat: reminderRepeat("repeat").notNull().default("none"),
  tag: itemTag("tag").notNull().default("general"),
  caseId: text("case_id"),
  vip: boolean("vip").notNull().default(false), // Drop 3A: VIP-bevakning
  completedAt: tstz("completed_at"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  index("reminders_owner_id_done_remind_at_idx").on(t.ownerId, t.done, t.remindAt),
  index("reminders_employee_id_idx").on(t.employeeId),
]);

// Work areas (arbetsomraden), e.g. Telefon, Chatt, Mejl, Back office. Archived rather than deleted when in use.
export const workAreas = pgTable("work_areas", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  color: text("color"),
  minStaff: integer("min_staff").notNull().default(1),
  sortOrder: integer("sort_order").notNull().default(0),
  archived: boolean("archived").notNull().default(false),
  createdAt: tstz("created_at").notNull().defaultNow(),
}, (t) => [
  check("work_areas_min_staff_check", sql`${t.minStaff} >= 0`),
  unique("work_areas_owner_id_name_key").on(t.ownerId, t.name),
]);

// Which work areas an employee is trained on / assigned to.
export const skillLevel = pgEnum("skill_level", ["certified", "training"]);

export const employeeWorkAreas = pgTable("employee_work_areas", {
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  workAreaId: uuid("work_area_id").notNull().references(() => workAreas.id, { onDelete: "cascade" }),
  level: skillLevel("level").notNull().default("certified"), // Drop 3A: certified | training
}, (t) => [primaryKey({ columns: [t.employeeId, t.workAreaId] })]);

// ---------- Release 1: absences, checklists ----------
export const absenceKind = pgEnum("absence_kind", ["sick", "vab", "vacation", "leave", "late", "other"]);

export const absences = pgTable("absences", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "restrict" }),
  kind: absenceKind("kind").notNull(),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  endsOn: date("ends_on", { mode: "string" }).notNull(),
  note: text("note"),
  createdAt: tstz("created_at").notNull().defaultNow(),
}, (t) => [
  check("absences_ends_on_check", sql`${t.endsOn} >= ${t.startsOn}`),
  index("absences_owner_id_starts_on_ends_on_idx").on(t.ownerId, t.startsOn, t.endsOn),
  index("absences_employee_id_starts_on_idx").on(t.employeeId, t.startsOn.desc()),
]);

// Daily checklists (e.g. Morgonmöte, Skiftöverlämning). Completions are per Stockholm date.
export const checklists = pgTable("checklists", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  archived: boolean("archived").notNull().default(false),
  createdAt: tstz("created_at").notNull().defaultNow(),
}, (t) => [unique("checklists_owner_id_name_key").on(t.ownerId, t.name)]);

export const checklistItems = pgTable("checklist_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  checklistId: uuid("checklist_id").notNull().references(() => checklists.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
}, (t) => [index("checklist_items_checklist_id_idx").on(t.checklistId)]);

export const checklistCompletions = pgTable("checklist_completions", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull().references(() => checklistItems.id, { onDelete: "cascade" }),
  completedOn: date("completed_on", { mode: "string" }).notNull(),
  completedAt: tstz("completed_at").notNull().defaultNow(),
}, (t) => [unique("checklist_completions_item_id_completed_on_key").on(t.itemId, t.completedOn)]);

// ---------- Release 2 Drop A: Snabbsvar (response templates) ----------
export const responseTemplates = pgTable("response_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  category: text("category").notNull().default("general"),
  body: text("body").notNull(),
  usageCount: integer("usage_count").notNull().default(0),
  lastUsedAt: tstz("last_used_at"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [index("response_templates_owner_id_idx").on(t.ownerId)]);

// ---------- Release 2 Drop B: coaching & QA log ----------
export const coachingSessions = pgTable("coaching_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  sessionDate: text("session_date").notNull(), // YYYY-MM-DD
  caseId: text("case_id"),
  workAreaId: uuid("work_area_id").references((): any => workAreas.id, { onDelete: "set null" }),
  qaScore: integer("qa_score"),
  summary: text("summary").notNull(),
  strengths: text("strengths"),
  actionItems: text("action_items"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  index("coaching_sessions_employee_id_session_date_idx").on(t.employeeId, t.sessionDate),
  check("coaching_sessions_qa_score_check", sql`${t.qaScore} between 0 and 100`),
  check("coaching_sessions_session_date_check", sql`${t.sessionDate} ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'`),
]);

// ---------- Release 2 Drop B: KPI log (per agent, or team-wide when employee_id is null) ----------
// owner_id is required so team-wide entries (no employee) stay scoped to their owner.
export const kpiEntries = pgTable("kpi_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  entryDate: text("entry_date").notNull(), // YYYY-MM-DD
  employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
  workAreaId: uuid("work_area_id").references((): any => workAreas.id, { onDelete: "set null" }),
  csat: doublePrecision("csat"),
  ahtSeconds: integer("aht_seconds"),
  fcrPercent: doublePrecision("fcr_percent"),
  volume: integer("volume"),
  notes: text("notes"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  index("kpi_entries_owner_id_entry_date_idx").on(t.ownerId, t.entryDate),
  index("kpi_entries_employee_id_entry_date_idx").on(t.employeeId, t.entryDate),
  check("kpi_entries_csat_check", sql`${t.csat} between 0 and 100`),
  check("kpi_entries_fcr_percent_check", sql`${t.fcrPercent} between 0 and 100`),
  check("kpi_entries_aht_seconds_check", sql`${t.ahtSeconds} >= 0`),
  check("kpi_entries_volume_check", sql`${t.volume} >= 0`),
  check("kpi_entries_entry_date_check", sql`${t.entryDate} ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'`),
]);

// ---------- Release 2 Drop B: onboarding checklists (introduktion) ----------
export const onboardingItems = pgTable("onboarding_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  category: text("category").notNull().default("general"),
  dueDayOffset: integer("due_day_offset"),
  completedAt: tstz("completed_at"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [index("onboarding_items_employee_id_idx").on(t.employeeId)]);

// ---------- Drop 3A: skill levels on employee work area links, languages ----------
// employee_work_areas gains a level; existing links default to "certified".
export const employeeLanguages = pgTable("employee_languages", {
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  language: text("language").notNull(), // e.g. "SV", "EN"
  level: skillLevel("level").notNull().default("certified"),
}, (t) => [primaryKey({ columns: [t.employeeId, t.language] })]);

// ---------- Drop 3A: breaks (Raster) ----------
export const breakKind = pgEnum("break_kind", ["break", "lunch"]);
export const breaks = pgTable("breaks", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "cascade" }),
  date: text("date").notNull(), // YYYY-MM-DD (Stockholm)
  kind: breakKind("kind").notNull().default("break"),
  startsAt: text("starts_at").notNull(), // HH:MM
  endsAt: text("ends_at").notNull(), // HH:MM
  workAreaId: uuid("work_area_id").references((): any => workAreas.id, { onDelete: "set null" }),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  index("breaks_owner_id_date_idx").on(t.ownerId, t.date),
  index("breaks_employee_id_date_idx").on(t.employeeId, t.date),
  check("breaks_ends_after_start_check", sql`${t.endsAt} > ${t.startsAt}`),
]);

// ---------- Drop 3A: incidents (Driftstörningar) ----------
export const incidents = pgTable("incidents", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  startedAt: tstz("started_at").notNull(),
  resolvedAt: tstz("resolved_at"), // null = active
  workaround: text("workaround").notNull().default(""),
  ticketId: text("ticket_id"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [index("incidents_owner_id_started_at_idx").on(t.ownerId, t.startedAt)]);

export const incidentWorkAreas = pgTable("incident_work_areas", {
  incidentId: uuid("incident_id").notNull().references(() => incidents.id, { onDelete: "cascade" }),
  workAreaId: uuid("work_area_id").notNull().references(() => workAreas.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.incidentId, t.workAreaId] })]);

// ---------- Drop 3B: Kundtrender (contact trends) ----------
export const contactTrends = pgTable("contact_trends", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  workAreaId: uuid("work_area_id").references((): any => workAreas.id, { onDelete: "set null" }),
  archived: boolean("archived").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [index("contact_trends_owner_id_idx").on(t.ownerId)]);

export const contactTrendCounts = pgTable("contact_trend_counts", {
  trendId: uuid("trend_id").notNull().references(() => contactTrends.id, { onDelete: "cascade" }),
  weekStart: text("week_start").notNull(), // Monday, YYYY-MM-DD
  count: integer("count").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.trendId, t.weekStart] }),
  check("contact_trend_counts_count_check", sql`${t.count} >= 0`),
]);

// ---------- Drop 3B: Team-puls ----------
export const teamPulseMood = pgEnum("team_pulse_mood", ["calm", "normal", "busy"]);
export const teamPulses = pgTable("team_pulses", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  date: text("date").notNull(), // YYYY-MM-DD, unique per owner
  mood: teamPulseMood("mood").notNull(),
  note: text("note"),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [unique("team_pulses_owner_id_date_key").on(t.ownerId, t.date)]);

// ---------- Drop 3B: Eskaleringskontakter ----------
export const escalationContacts = pgTable("escalation_contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  area: text("area").notNull(),
  contact: text("contact").notNull(),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [index("escalation_contacts_owner_id_idx").on(t.ownerId)]);

// ---------- Drop 3B: Snabbfångst / Inkorg ----------
export const quickCaptureStatus = pgEnum("quick_capture_status", ["inbox", "converted", "dismissed"]);
export const quickCaptures = pgTable("quick_captures", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  status: quickCaptureStatus("status").notNull().default("inbox"),
  convertedToType: text("converted_to_type"), // reminder | task | note
  convertedToId: uuid("converted_to_id"),
  createdAt: tstz("created_at").notNull().defaultNow(),
}, (t) => [
  index("quick_captures_owner_id_status_idx").on(t.ownerId, t.status),
  check("quick_captures_converted_to_type_check", sql`${t.convertedToType} in ('reminder', 'task', 'note')`),
]);
