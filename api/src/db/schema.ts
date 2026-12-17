import { sql } from "drizzle-orm";
import {
  bigint, time, boolean, char, check, customType, date, index, pgEnum, pgTable, text, timestamp, unique, uuid,
} from "drizzle-orm/pg-core";

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const userRole = pgEnum("user_role", ["owner", "employee"]);
export const taskStatus = pgEnum("task_status", ["todo", "in_progress", "done"]);
export const taskPriority = pgEnum("task_priority", ["low", "normal", "high"]);
export const txnKind = pgEnum("txn_kind", ["income", "expense"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: citext("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  role: userRole("role").notNull().default("owner"),
  currency: char("currency", { length: 3 }).notNull().default("SEK"),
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
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [index("employees_owner_id_active_idx").on(t.ownerId, t.active)]);

export const shifts = pgTable("shifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  employeeId: uuid("employee_id").notNull().references(() => employees.id, { onDelete: "restrict" }),
  startsAt: tstz("starts_at").notNull(),
  endsAt: tstz("ends_at").notNull(),
  location: text("location"),
  note: text("note"),
}, (t) => [
  check("shifts_ends_at_check", sql`${t.endsAt} > ${t.startsAt}`),
  index("shifts_owner_id_starts_at_idx").on(t.ownerId, t.startsAt),
  index("shifts_employee_id_starts_at_idx").on(t.employeeId, t.startsAt),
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
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
}, (t) => [
  check("notes_check", sql`num_nonnulls(${t.employeeId}, ${t.taskId}) <= 1`),
  index("notes_owner_id_updated_at_idx").on(t.ownerId, t.updatedAt.desc()),
  index("notes_employee_id_idx").on(t.employeeId),
]);

export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: txnKind("kind").notNull(),
  color: text("color"),
  icon: text("icon"),
  archived: boolean("archived").notNull().default(false),
}, (t) => [unique("categories_owner_id_name_kind_key").on(t.ownerId, t.name, t.kind)]);

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
  kind: txnKind("kind").notNull(),
  amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
  occurredOn: date("occurred_on", { mode: "string" }).notNull(),
  description: text("description"),
  source: text("source").notNull().default("manual"),
  externalRef: text("external_ref"),
  createdAt: tstz("created_at").notNull().defaultNow(),
}, (t) => [
  check("transactions_amount_minor_check", sql`${t.amountMinor} > 0`),
  unique("transactions_owner_id_source_external_ref_key").on(t.ownerId, t.source, t.externalRef),
  index("transactions_owner_id_occurred_on_idx").on(t.ownerId, t.occurredOn.desc()),
]);

export const budgets = pgTable("budgets", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  categoryId: uuid("category_id").notNull().references(() => categories.id, { onDelete: "cascade" }),
  month: date("month", { mode: "string" }).notNull(),
  limitMinor: bigint("limit_minor", { mode: "number" }).notNull(),
}, (t) => [
  check("budgets_month_check", sql`date_trunc('month', ${t.month}) = ${t.month}`),
  check("budgets_limit_minor_check", sql`${t.limitMinor} >= 0`),
  unique("budgets_owner_id_category_id_month_key").on(t.ownerId, t.categoryId, t.month),
]);

// Reusable shift presets (e.g. 07:00-15:00). end_time < start_time means the shift runs past midnight.
export const shiftTemplates = pgTable("shift_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  startTime: time("start_time").notNull(),
  endTime: time("end_time").notNull(),
  location: text("location"),
  createdAt: tstz("created_at").notNull().defaultNow(),
}, (t) => [index("shift_templates_owner_id_idx").on(t.ownerId)]);
