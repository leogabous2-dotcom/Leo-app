CREATE TABLE "coaching_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"session_date" text NOT NULL,
	"case_id" text,
	"work_area_id" uuid,
	"qa_score" integer,
	"summary" text NOT NULL,
	"strengths" text,
	"action_items" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coaching_sessions_qa_score_check" CHECK ("coaching_sessions"."qa_score" between 0 and 100),
	CONSTRAINT "coaching_sessions_session_date_check" CHECK ("coaching_sessions"."session_date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
);
--> statement-breakpoint
CREATE TABLE "kpi_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"entry_date" text NOT NULL,
	"employee_id" uuid,
	"work_area_id" uuid,
	"csat" double precision,
	"aht_seconds" integer,
	"fcr_percent" double precision,
	"volume" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kpi_entries_csat_check" CHECK ("kpi_entries"."csat" between 0 and 100),
	CONSTRAINT "kpi_entries_fcr_percent_check" CHECK ("kpi_entries"."fcr_percent" between 0 and 100),
	CONSTRAINT "kpi_entries_aht_seconds_check" CHECK ("kpi_entries"."aht_seconds" >= 0),
	CONSTRAINT "kpi_entries_volume_check" CHECK ("kpi_entries"."volume" >= 0),
	CONSTRAINT "kpi_entries_entry_date_check" CHECK ("kpi_entries"."entry_date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
);
--> statement-breakpoint
CREATE TABLE "onboarding_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"due_day_offset" integer,
	"completed_at" timestamp with time zone,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coaching_sessions" ADD CONSTRAINT "coaching_sessions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_sessions" ADD CONSTRAINT "coaching_sessions_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kpi_entries" ADD CONSTRAINT "kpi_entries_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kpi_entries" ADD CONSTRAINT "kpi_entries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kpi_entries" ADD CONSTRAINT "kpi_entries_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "onboarding_items" ADD CONSTRAINT "onboarding_items_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coaching_sessions_employee_id_session_date_idx" ON "coaching_sessions" USING btree ("employee_id","session_date");--> statement-breakpoint
CREATE INDEX "kpi_entries_owner_id_entry_date_idx" ON "kpi_entries" USING btree ("owner_id","entry_date");--> statement-breakpoint
CREATE INDEX "kpi_entries_employee_id_entry_date_idx" ON "kpi_entries" USING btree ("employee_id","entry_date");--> statement-breakpoint
CREATE INDEX "onboarding_items_employee_id_idx" ON "onboarding_items" USING btree ("employee_id");