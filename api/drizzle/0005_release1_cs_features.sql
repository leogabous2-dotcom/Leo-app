CREATE TYPE "public"."absence_kind" AS ENUM('sick', 'vab', 'vacation', 'leave', 'late', 'other');--> statement-breakpoint
ALTER TYPE "public"."reminder_repeat" ADD VALUE 'biweekly' BEFORE 'monthly';--> statement-breakpoint
CREATE TABLE "absences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" "absence_kind" NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "absences_ends_on_check" CHECK ("absences"."ends_on" >= "absences"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "checklist_completions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"completed_on" date NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checklist_completions_item_id_completed_on_key" UNIQUE("item_id","completed_on")
);
--> statement-breakpoint
CREATE TABLE "checklist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checklist_id" uuid NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checklists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checklists_owner_id_name_key" UNIQUE("owner_id","name")
);
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "last_one_on_one_on" date;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "one_on_one_interval_days" integer DEFAULT 14;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "case_id" text;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_completions" ADD CONSTRAINT "checklist_completions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_completions" ADD CONSTRAINT "checklist_completions_item_id_checklist_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."checklist_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_items" ADD CONSTRAINT "checklist_items_checklist_id_checklists_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."checklists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklists" ADD CONSTRAINT "checklists_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "absences_owner_id_starts_on_ends_on_idx" ON "absences" USING btree ("owner_id","starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "absences_employee_id_starts_on_idx" ON "absences" USING btree ("employee_id","starts_on" DESC);--> statement-breakpoint
CREATE INDEX "checklist_items_checklist_id_idx" ON "checklist_items" USING btree ("checklist_id");--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_one_on_one_interval_days_check" CHECK ("employees"."one_on_one_interval_days" > 0);