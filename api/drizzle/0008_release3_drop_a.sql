CREATE TYPE "public"."break_kind" AS ENUM('break', 'lunch');--> statement-breakpoint
CREATE TYPE "public"."skill_level" AS ENUM('certified', 'training');--> statement-breakpoint
CREATE TABLE "breaks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" text NOT NULL,
	"kind" "break_kind" DEFAULT 'break' NOT NULL,
	"starts_at" text NOT NULL,
	"ends_at" text NOT NULL,
	"work_area_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "breaks_ends_after_start_check" CHECK ("breaks"."ends_at" > "breaks"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "employee_languages" (
	"employee_id" uuid NOT NULL,
	"language" text NOT NULL,
	"level" "skill_level" DEFAULT 'certified' NOT NULL,
	CONSTRAINT "employee_languages_employee_id_language_pk" PRIMARY KEY("employee_id","language")
);
--> statement-breakpoint
CREATE TABLE "incident_work_areas" (
	"incident_id" uuid NOT NULL,
	"work_area_id" uuid NOT NULL,
	CONSTRAINT "incident_work_areas_incident_id_work_area_id_pk" PRIMARY KEY("incident_id","work_area_id")
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"workaround" text DEFAULT '' NOT NULL,
	"ticket_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employee_work_areas" ADD COLUMN "level" "skill_level" DEFAULT 'certified' NOT NULL;--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "vip" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "breaks" ADD CONSTRAINT "breaks_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "breaks" ADD CONSTRAINT "breaks_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "breaks" ADD CONSTRAINT "breaks_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_languages" ADD CONSTRAINT "employee_languages_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_work_areas" ADD CONSTRAINT "incident_work_areas_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incident_work_areas" ADD CONSTRAINT "incident_work_areas_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "breaks_owner_id_date_idx" ON "breaks" USING btree ("owner_id","date");--> statement-breakpoint
CREATE INDEX "breaks_employee_id_date_idx" ON "breaks" USING btree ("employee_id","date");--> statement-breakpoint
CREATE INDEX "incidents_owner_id_started_at_idx" ON "incidents" USING btree ("owner_id","started_at");