CREATE TABLE "employee_work_areas" (
	"employee_id" uuid NOT NULL,
	"work_area_id" uuid NOT NULL,
	CONSTRAINT "employee_work_areas_employee_id_work_area_id_pk" PRIMARY KEY("employee_id","work_area_id")
);
--> statement-breakpoint
CREATE TABLE "work_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"min_staff" integer DEFAULT 1 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_areas_owner_id_name_key" UNIQUE("owner_id","name"),
	CONSTRAINT "work_areas_min_staff_check" CHECK ("work_areas"."min_staff" >= 0)
);
--> statement-breakpoint
ALTER TABLE "shift_templates" ADD COLUMN "work_area_id" uuid;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "work_area_id" uuid;--> statement-breakpoint
ALTER TABLE "employee_work_areas" ADD CONSTRAINT "employee_work_areas_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_work_areas" ADD CONSTRAINT "employee_work_areas_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_areas" ADD CONSTRAINT "work_areas_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_work_area_id_work_areas_id_fk" FOREIGN KEY ("work_area_id") REFERENCES "public"."work_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shifts_owner_id_work_area_id_starts_at_idx" ON "shifts" USING btree ("owner_id","work_area_id","starts_at");